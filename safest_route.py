from route_api import get_route
from route_safety import analyze_route


def find_safest_route(start_lat, start_lon, end_lat, end_lon):

    routes = get_route(
        start_lat,
        start_lon,
        end_lat,
        end_lon
    )

    analyzed_routes = []

    print(f"\nFound {len(routes)} route(s). Analyzing safety...")

    for route in routes:

        safety = analyze_route(route["points"])

        analyzed_routes.append({
            "route_number": route["route_number"],
            "distance_km": route["distance_km"],
            "duration_minutes": route["duration_minutes"],
            "safety_score": safety["overall_safety_score"],
            "safety_category": safety["safety_category"],
            "alerts": safety["alerts"],
            "full_geometry": route["full_geometry"]
        })

    # Highest safety score wins
    safest = max(
        analyzed_routes,
        key=lambda route: route["safety_score"]
    )

    return {
        "recommended_route": safest,
        "all_routes": analyzed_routes
    }


if __name__ == "__main__":

    # Bengaluru test journey
    result = find_safest_route(
        start_lat=12.9716,
        start_lon=77.5946,
        end_lat=12.9352,
        end_lon=77.6245
    )

    print("\n================================")
    print("SAFEPATH AI ROUTE COMPARISON")
    print("================================")

    for route in result["all_routes"]:

        print(f"\nRoute {route['route_number']}")
        print("Distance:", route["distance_km"], "km")
        print("Duration:", route["duration_minutes"], "minutes")
        print("Safety Score:", route["safety_score"], "/ 10")
        print("Category:", route["safety_category"])

        if route["alerts"]:
            print("Alerts:")
            for alert in route["alerts"][:5]:
                print("-", alert)

    recommended = result["recommended_route"]

    print("\n================================")
    print("RECOMMENDED SAFEST ROUTE")
    print("================================")
    print("Route:", recommended["route_number"])
    print("Safety Score:", recommended["safety_score"], "/ 10")
    print("Distance:", recommended["distance_km"], "km")
    print("Duration:", recommended["duration_minutes"], "minutes")