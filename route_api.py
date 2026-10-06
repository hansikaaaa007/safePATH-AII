import requests


def get_route(start_lat, start_lon, end_lat, end_lon):
    """
    Gets a real driving route from source to destination.
    Uses OSRM for development/testing.
    """

    url = (
        f"https://router.project-osrm.org/route/v1/driving/"
        f"{start_lon},{start_lat};{end_lon},{end_lat}"
    )

    params = {
        "overview": "full",
        "geometries": "geojson",
        "alternatives": "true",
        "steps": "false"
    }

    response = requests.get(url, params=params, timeout=30)
    response.raise_for_status()

    data = response.json()

    if data.get("code") != "Ok" or not data.get("routes"):
        raise Exception("No route found.")

    routes = []

    for index, route in enumerate(data["routes"]):

        # OSRM returns longitude, latitude
        coordinates = route["geometry"]["coordinates"]

        # Convert to latitude, longitude
        route_points = [
            (latitude, longitude)
            for longitude, latitude in coordinates
        ]

        # Sample points so analysis is not unnecessarily slow
        sampled_points = route_points[::20]

        # Always include final destination
        if route_points[-1] not in sampled_points:
            sampled_points.append(route_points[-1])

        routes.append({
            "route_number": index + 1,
            "distance_km": round(route["distance"] / 1000, 2),
            "duration_minutes": round(route["duration"] / 60, 2),
            "points": sampled_points,
            "full_geometry": coordinates
        })

    return routes


if __name__ == "__main__":

    # Bengaluru test
    routes = get_route(
        12.9716,
        77.5946,
        12.9352,
        77.6245
    )

    for route in routes:
        print("\nRoute:", route["route_number"])
        print("Distance:", route["distance_km"], "km")
        print("Duration:", route["duration_minutes"], "minutes")
        print("Safety analysis points:", len(route["points"]))