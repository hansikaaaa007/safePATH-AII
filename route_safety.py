from location_safety import get_route_safety_batch


def analyze_route(route_points, hour=None, traveler_profile=None):
    """
    route_points = list of GPS coordinates:
    [(latitude, longitude), ...]

    hour = local hour (0-23) to evaluate risk for. None = current
    real-world hour.

    traveler_profile = optional dict with "age", "experience_years",
    "group_size" -- personalises the assessment (solo travel, young/
    inexperienced travelers get an adjusted, more cautious score).
    """

    if not route_points:
        return None

    results = get_route_safety_batch(
        route_points, hour=hour, traveler_profile=traveler_profile
    )

    if not results:
        return None

    scored_results = [r for r in results if r["safety_score"] is not None]

    if scored_results:

        average_score = sum(
            r["safety_score"] for r in scored_results
        ) / len(scored_results)

        average_crime_rate = sum(
            r["crime_rate"] for r in scored_results
        ) / len(scored_results)

        average_accident_rate = sum(
            r["accident_rate"] for r in scored_results
        ) / len(scored_results)

        if average_score >= 7.5:
            category = "Safe"
        elif average_score >= 5.5:
            category = "Moderate"
        elif average_score >= 3.5:
            category = "Risky"
        else:
            category = "Unsafe"

    else:

        average_score = None
        average_crime_rate = None
        average_accident_rate = None
        category = "No Data Available"

    # Detect risky / low-confidence / uncovered / time-sensitive spots
    alerts = []

    for result in results:

        location_label = result["nearest_reference_area"]

        if result["out_of_coverage"]:

            alerts.append(
                f"No safety data available near {location_label} "
                f"(outside Bengaluru dataset coverage)"
            )

            continue

        if result["night_high_crime_alert"]:

            alerts.append(
                f"⚠ High crime area near {location_label} -- "
                f"not advisable to travel alone at this time of night"
            )

        elif result["crime_rate"] >= 7:

            alerts.append(
                f"High crime alert near {location_label}"
            )

        if result["accident_rate"] >= 7:
            alerts.append(
                f"Accident-prone zone near {location_label}"
            )

        if result["safety_score"] < 3.5:
            alerts.append(
                f"Unsafe road segment near {location_label}"
            )

        if result["is_estimated"]:
            alerts.append(
                f"Safety estimated from nearby areas near {location_label} "
                f"(no direct data for this exact road)"
            )

    alerts = list(dict.fromkeys(alerts))

    # Short "facts" the frontend can show directly on each route --
    # requested by project guide alongside the raw score
    out_of_coverage_count = sum(1 for r in results if r["out_of_coverage"])
    estimated_count = sum(
        1 for r in results
        if r["is_estimated"] and not r["out_of_coverage"]
    )
    night_alert_count = sum(
        1 for r in results if r.get("night_high_crime_alert")
    )

    return {
        "overall_safety_score": (
            round(average_score, 2) if average_score is not None else None
        ),
        "safety_category": category,
        "average_crime_rate": (
            round(average_crime_rate, 2)
            if average_crime_rate is not None else None
        ),
        "average_accident_rate": (
            round(average_accident_rate, 2)
            if average_accident_rate is not None else None
        ),
        "locations_analyzed": len(results),
        "locations_with_data": len(scored_results),
        "points_out_of_coverage": out_of_coverage_count,
        "points_estimated": estimated_count,
        "points_with_night_alert": night_alert_count,
        "alerts": alerts,
        "route_details": results
    }


if __name__ == "__main__":

    test_route = [
        (12.9716, 77.5946),
        (12.9750, 77.6000),
        (12.9800, 77.6100),
        (12.9850, 77.6200)
    ]

    result = analyze_route(test_route, hour=1)

    print("\nSAFEPATH ROUTE ANALYSIS (1 AM)")
    print("--------------------------------")
    print("Overall Safety Score:", result["overall_safety_score"])
    print("Category:", result["safety_category"])

    print("\nALERTS")
    for alert in result["alerts"]:
        print("-", alert)
