import joblib
import pandas as pd

MODEL_PATH = "model/safety_model.pkl"

# Load trained model once
model_data = joblib.load(MODEL_PATH)

model = model_data["model"]
features = model_data["features"]


def _score_to_category(score):

    if score >= 7.5:
        return "Safe"
    elif score >= 5.5:
        return "Moderate"
    elif score >= 3.5:
        return "Risky"
    else:
        return "Unsafe"


def predict_safety_batch(rows):
    """
    Score MANY points in a single model call instead of one at a time.
    This is the efficient path -- scoring a route with, say, 40
    sampled points used to mean 40 separate DataFrame constructions
    and 40 separate model.predict() calls. This does it in one.

    rows: list of dicts, each with the 7 feature keys used below.
    Returns: list of {"safety_score", "safety_category"}, same order.
    """

    if not rows:
        return []

    input_data = pd.DataFrame(rows)[features]

    raw_scores = model.predict(input_data)

    results = []

    for raw_score in raw_scores:

        score = max(0.0, min(10.0, float(raw_score)))

        results.append({
            "safety_score": round(score, 2),
            "safety_category": _score_to_category(score)
        })

    return results


def predict_safety(
    crime_rate,
    accident_rate,
    env_factor,
    population,
    traffic,
    time_risk_factor,
    zone_pressure_index
):
    """Single-point convenience wrapper around predict_safety_batch."""

    result = predict_safety_batch([{
        "crime_rate": crime_rate,
        "accident_rate": accident_rate,
        "env_factor": env_factor,
        "population": population,
        "traffic": traffic,
        "time_risk_factor": time_risk_factor,
        "zone_pressure_index": zone_pressure_index
    }])

    return result[0]


# Test prediction
if __name__ == "__main__":

    result = predict_safety(
        crime_rate=3.0,
        accident_rate=2.0,
        env_factor=7.0,
        population=5000,
        traffic=4.0,
        time_risk_factor=3.0,
        zone_pressure_index=4.0
    )

    print("SafePath AI Prediction")
    print("----------------------")
    print("Safety Score:", result["safety_score"])
    print("Category:", result["safety_category"])