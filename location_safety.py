import datetime
import numpy as np
import pandas as pd
from scipy.spatial import cKDTree
from predictor import predict_safety_batch

# Load dataset once
dataset = pd.read_csv("data/bengaluru_safepath_database.csv")

FEATURE_COLUMNS = [
    "crime_rate",
    "accident_rate",
    "env_factor",
    "population",
    "traffic",
    "time_risk_factor",
    "zone_pressure_index"
]

# How many known points contribute to any new location's estimate
NEIGHBORS_TO_USE = min(6, len(dataset))

# Within Bengaluru but not an exact CSV road: interpolate confidently
LOCAL_CONFIDENT_KM = 2.0

# Beyond this, we're not in Bengaluru anymore -- the dataset has
# nothing meaningful to say about this place, so don't fake a score
OUT_OF_COVERAGE_KM = 20.0

# Hours (24h, local time) treated as "night"
NIGHT_HOURS = set(range(22, 24)) | set(range(0, 5))

NIGHT_CRIME_MULTIPLIER = 1.35
NIGHT_TIME_RISK_MULTIPLIER = 1.5
NIGHT_HIGH_CRIME_THRESHOLD = 6.0

# --------------------------------------------------------------
# TRAVELER PROFILE ADJUSTMENTS
# Requested by project guide: age, driving experience, and group
# size should meaningfully influence the safety assessment, not
# just be collected and ignored. These are engineering judgment
# multipliers (not derived from the dataset), same category as the
# night-time multipliers above -- documented here for the report.
# --------------------------------------------------------------

# Traveling alone raises effective personal risk from crime --
# this mirrors real safety guidance (groups are safer than solo
# travel, especially at night; combines multiplicatively with the
# night multiplier above for a compounding solo+night effect).
SOLO_TRAVEL_CRIME_MULTIPLIER = 1.40

# Less experienced drivers face higher real-world accident risk.
# Applied when experience is under 2 years.
INEXPERIENCED_DRIVER_MULTIPLIER = 1.40

# Very young or older travelers are statistically more vulnerable
# in accidents (slower reaction time in very young/elderly, or
# less road experience in very young). Applied once (not stacked
# with the inexperience multiplier) if either condition is met.
VULNERABLE_AGE_MULTIPLIER = 1.30
VULNERABLE_AGE_YOUNG_THRESHOLD = 21
VULNERABLE_AGE_OLD_THRESHOLD = 65


def _traveler_multipliers(traveler_profile):
    """
    Returns (crime_multiplier, accident_multiplier) for the given
    traveler profile. Returns (1.0, 1.0) if no profile given -- the
    system works fine without this information, it just can't
    personalise the score.
    """

    if not traveler_profile:
        return 1.0, 1.0

    crime_multiplier = 1.0
    accident_multiplier = 1.0

    group_size = traveler_profile.get("group_size")

    if group_size is not None and group_size <= 1:
        crime_multiplier *= SOLO_TRAVEL_CRIME_MULTIPLIER

    experience_years = traveler_profile.get("experience_years")
    age = traveler_profile.get("age")

    is_inexperienced = (
        experience_years is not None and experience_years < 2
    )

    is_vulnerable_age = age is not None and (
        age < VULNERABLE_AGE_YOUNG_THRESHOLD or
        age > VULNERABLE_AGE_OLD_THRESHOLD
    )

    # Use the larger of the two rather than stacking both, to avoid
    # an unrealistically extreme combined penalty
    if is_inexperienced or is_vulnerable_age:
        accident_multiplier *= max(
            INEXPERIENCED_DRIVER_MULTIPLIER if is_inexperienced else 1.0,
            VULNERABLE_AGE_MULTIPLIER if is_vulnerable_age else 1.0
        )

    return crime_multiplier, accident_multiplier

# --------------------------------------------------------------
# ACCURACY FIX: build the spatial index in real KILOMETRES, not
# raw lat/lon degrees. A degree of longitude is shorter than a
# degree of latitude away from the equator (by a factor of
# cos(latitude)) -- at Bengaluru's ~13 deg N this was previously
# understating east-west distances by about 2.6%, which quietly
# skews which points count as "nearest" for interpolation. This
# uses a standard equirectangular projection, which is accurate
# enough for a city-sized area without the cost of full haversine
# math on every query.
# --------------------------------------------------------------

_MEAN_LAT_RAD = np.radians(dataset["latitude"].mean())
_KM_PER_DEG_LAT = 111.32
_KM_PER_DEG_LON = 111.32 * np.cos(_MEAN_LAT_RAD)


def _project_to_km(latitudes, longitudes):

    x_km = np.asarray(longitudes) * _KM_PER_DEG_LON
    y_km = np.asarray(latitudes) * _KM_PER_DEG_LAT

    return np.column_stack([x_km, y_km])


_dataset_points_km = _project_to_km(
    dataset["latitude"].values, dataset["longitude"].values
)

spatial_tree = cKDTree(_dataset_points_km)


def _is_night(hour):
    return hour in NIGHT_HOURS


def get_route_safety_batch(points, hour=None, traveler_profile=None):
    """
    Score MANY (latitude, longitude) points in one efficient pass --
    a single batched spatial-index query, fully vectorised
    interpolation math, and a single model.predict() call, instead of
    doing all of that separately for every point along a route.

    points: list of (latitude, longitude) tuples
    hour: local hour (0-23) to evaluate risk for; None = current hour
    traveler_profile: optional dict with "age", "experience_years",
        "group_size" -- personalises the risk assessment (e.g. solo
        travel amplifies crime risk, inexperienced/vulnerable-age
        travelers amplify accident risk). None = no personalisation.

    Returns a list of result dicts, same order as `points`.
    """

    if not points:
        return []

    if hour is None:
        hour = datetime.datetime.now().hour

    night = _is_night(hour)

    solo_multiplier, vulnerability_multiplier = _traveler_multipliers(
        traveler_profile
    )

    latitudes = np.array([p[0] for p in points], dtype=float)
    longitudes = np.array([p[1] for p in points], dtype=float)

    query_points_km = _project_to_km(latitudes, longitudes)

    # One batched query for every point at once
    distances_km, indices = spatial_tree.query(
        query_points_km, k=NEIGHBORS_TO_USE
    )

    # When there's only 1 point, scipy can collapse dimensions --
    # make sure we always have consistent 2D shape (n_points, k)
    distances_km = np.atleast_2d(distances_km)
    indices = np.atleast_2d(indices)

    nearest_distance_km = distances_km[:, 0]
    nearest_indices = indices[:, 0]

    out_of_coverage_mask = nearest_distance_km > OUT_OF_COVERAGE_KM

    # Inverse-distance weights for every point's neighbour set at once
    weights = 1.0 / (distances_km + 0.05) ** 2
    weights = weights / weights.sum(axis=1, keepdims=True)

    # Vectorised interpolation: for each feature column, gather the
    # neighbour values for every point and take the weighted average
    interpolated = {}

    for column in FEATURE_COLUMNS:

        column_values = dataset[column].values[indices]  # (n_points, k)
        interpolated[column] = np.sum(column_values * weights, axis=1)

    raw_crime_rate = interpolated["crime_rate"]
    raw_accident_rate = interpolated["accident_rate"]

    crime_rate_for_model = raw_crime_rate.copy()
    accident_rate_for_model = raw_accident_rate.copy()
    time_risk_for_model = interpolated["time_risk_factor"].copy()

    if night:
        crime_rate_for_model = crime_rate_for_model * NIGHT_CRIME_MULTIPLIER
        time_risk_for_model = np.minimum(
            10.0, time_risk_for_model * NIGHT_TIME_RISK_MULTIPLIER
        )

    # Traveler-profile personalisation (solo travel / age / experience)
    crime_rate_for_model = crime_rate_for_model * solo_multiplier
    accident_rate_for_model = accident_rate_for_model * vulnerability_multiplier

    crime_rate_for_model = np.minimum(10.0, crime_rate_for_model)
    accident_rate_for_model = np.minimum(10.0, accident_rate_for_model)

    # Build the batch of feature rows for every IN-COVERAGE point
    in_coverage_idx = np.where(~out_of_coverage_mask)[0]

    predictions_by_index = {}

    if len(in_coverage_idx) > 0:

        rows = []

        for i in in_coverage_idx:

            rows.append({
                "crime_rate": crime_rate_for_model[i],
                "accident_rate": accident_rate_for_model[i],
                "env_factor": interpolated["env_factor"][i],
                "population": interpolated["population"][i],
                "traffic": interpolated["traffic"][i],
                "time_risk_factor": time_risk_for_model[i],
                "zone_pressure_index": interpolated["zone_pressure_index"][i]
            })

        predictions = predict_safety_batch(rows)

        for i, prediction in zip(in_coverage_idx, predictions):
            predictions_by_index[i] = prediction

    results = []

    for i in range(len(points)):

        nearest_row = dataset.iloc[nearest_indices[i]]

        base_info = {
            "latitude": float(latitudes[i]),
            "longitude": float(longitudes[i]),
            "nearest_reference_road": str(nearest_row["road_name"]),
            "nearest_reference_area": str(nearest_row["area"]),
            "nearest_reference_distance_km": round(
                float(nearest_distance_km[i]), 3
            ),
            "hour_evaluated": hour,
            "is_night": night
        }

        if out_of_coverage_mask[i]:

            results.append({
                **base_info,
                "is_estimated": True,
                "out_of_coverage": True,
                "crime_rate": None,
                "accident_rate": None,
                "safety_score": None,
                "safety_category": "No Data (Outside Bengaluru Dataset)",
                "night_high_crime_alert": False
            })

            continue

        prediction = predictions_by_index[i]

        night_high_crime_alert = bool(
            night and raw_crime_rate[i] >= NIGHT_HIGH_CRIME_THRESHOLD
        )

        results.append({
            **base_info,
            "is_estimated": bool(nearest_distance_km[i] > LOCAL_CONFIDENT_KM),
            "out_of_coverage": False,
            "crime_rate": round(float(raw_crime_rate[i]), 2),
            "accident_rate": round(float(raw_accident_rate[i]), 2),
            "safety_score": prediction["safety_score"],
            "safety_category": prediction["safety_category"],
            "night_high_crime_alert": night_high_crime_alert,
            "personalized_for_solo_travel": solo_multiplier > 1.0,
            "personalized_for_vulnerability": vulnerability_multiplier > 1.0
        })

    return results


def get_location_safety(latitude, longitude, hour=None, traveler_profile=None):
    """Single-point convenience wrapper around the batch function."""

    return get_route_safety_batch(
        [(latitude, longitude)], hour=hour, traveler_profile=traveler_profile
    )[0]


if __name__ == "__main__":

    result_day = get_location_safety(12.9716, 77.5946, hour=14)
    result_night = get_location_safety(12.9716, 77.5946, hour=1)

    print("\nDAYTIME (2 PM)")
    for key, value in result_day.items():
        print(f"{key}: {value}")

    print("\nNIGHT (1 AM)")
    for key, value in result_night.items():
        print(f"{key}: {value}")
