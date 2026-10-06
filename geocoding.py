import os
import requests

NOMINATIM_URL = "https://nominatim.openstreetmap.org/search"

HEADERS = {
    "User-Agent": "SafePathAI-EngineeringProject/1.0"
}

GOOGLE_MAPS_API_KEY = os.environ.get("GOOGLE_MAPS_API_KEY", "").strip()

GOOGLE_AUTOCOMPLETE_URL = "https://places.googleapis.com/v1/places:autocomplete"
GOOGLE_PLACE_DETAILS_URL = "https://places.googleapis.com/v1/places/{place_id}"
GOOGLE_GEOCODE_URL = "https://maps.googleapis.com/maps/api/geocode/json"

BENGALURU_LAT = 12.9716
BENGALURU_LNG = 77.5946
BENGALURU_BIAS_RADIUS_METERS = 50000.0


def _google_autocomplete_predictions(query, limit):

    headers = {
        "Content-Type": "application/json",
        "X-Goog-Api-Key": GOOGLE_MAPS_API_KEY,
        "X-Goog-FieldMask":
            "suggestions.placePrediction.placeId,"
            "suggestions.placePrediction.text"
    }

    body = {
        "input": query,
        "includedRegionCodes": ["in"],
        "locationBias": {
            "circle": {
                "center": {
                    "latitude": BENGALURU_LAT,
                    "longitude": BENGALURU_LNG
                },
                "radius": BENGALURU_BIAS_RADIUS_METERS
            }
        }
    }

    response = requests.post(
        GOOGLE_AUTOCOMPLETE_URL,
        json=body,
        headers=headers,
        timeout=10
    )

    response.raise_for_status()

    data = response.json()

    return data.get("suggestions", [])[:limit]


def _google_place_details(place_id):

    headers = {
        "X-Goog-Api-Key": GOOGLE_MAPS_API_KEY,
        "X-Goog-FieldMask": "location,formattedAddress,displayName"
    }

    response = requests.get(
        GOOGLE_PLACE_DETAILS_URL.format(place_id=place_id),
        headers=headers,
        timeout=10
    )

    response.raise_for_status()

    return response.json()


def _google_search_places(query, limit):

    if not GOOGLE_MAPS_API_KEY:
        return None

    try:

        predictions = _google_autocomplete_predictions(query, limit)

        results = []

        for prediction in predictions:

            place = prediction.get("placePrediction", {})
            place_id = place.get("placeId")
            fallback_text = place.get("text", {}).get("text", "")

            if not place_id:
                continue

            details = _google_place_details(place_id)

            location = details.get("location", {})
            latitude = location.get("latitude")
            longitude = location.get("longitude")

            if latitude is None or longitude is None:
                continue

            results.append({
                "display_name": details.get(
                    "formattedAddress", fallback_text
                ),
                "latitude": latitude,
                "longitude": longitude
            })

        return results

    except requests.RequestException as error:

        print(f"[SafePath AI] Google Places call failed: {error}")

        if hasattr(error, "response") and error.response is not None:
            print(f"[SafePath AI] Google response body: {error.response.text}")

        return None


def _google_geocode(address):

    if not GOOGLE_MAPS_API_KEY:
        return None

    try:

        params = {
            "address": address,
            "key": GOOGLE_MAPS_API_KEY,
            "region": "in",
            "components": "country:IN"
        }

        response = requests.get(
            GOOGLE_GEOCODE_URL,
            params=params,
            timeout=10
        )

        response.raise_for_status()

        data = response.json()

        if data.get("status") != "OK" or not data.get("results"):
            return None

        result = data["results"][0]
        location = result["geometry"]["location"]

        return {
            "latitude": location["lat"],
            "longitude": location["lng"],
            "display_name": result["formatted_address"]
        }

    except requests.RequestException:
        return None


LANDMARK_OVERRIDES = [
    {
        "keywords": ["christ", "yeshwanthpur"],
        "exclude": [],
        "display_name": "CHRIST (Deemed to be University), "
                         "Yeshwanthpur Campus, Nagasandra, "
                         "Near Tumkur Road, Bengaluru, Karnataka 560073",
        "latitude": 13.0433,
        "longitude": 77.5107
    },
    {
        "keywords": ["christ"],
        "exclude": ["yeshwanthpur"],
        "display_name": "CHRIST (Deemed to be University), "
                         "Hosur Road, Bengaluru, Karnataka 560029",
        "latitude": 12.9346,
        "longitude": 77.6060
    }
]


def _check_landmark_overrides(query):

    query_lower = query.strip().lower()

    matches = []

    for entry in LANDMARK_OVERRIDES:

        if all(keyword in query_lower for keyword in entry["keywords"]) \
                and not any(bad in query_lower for bad in entry["exclude"]):

            matches.append({
                "display_name": entry["display_name"],
                "latitude": entry["latitude"],
                "longitude": entry["longitude"]
            })

    return matches


def _nominatim_search(query, limit):

    query = query.strip()

    attempts = [
        {
            "q": query,
            "format": "json",
            "limit": limit,
            "countrycodes": "in",
            "addressdetails": 1,
            "viewbox": "77.35,13.15,77.85,12.75",
            "bounded": 0
        },
        {
            "q": query,
            "format": "json",
            "limit": limit,
            "countrycodes": "in",
            "addressdetails": 1
        },
        {
            "q": query,
            "format": "json",
            "limit": limit,
            "addressdetails": 1
        }
    ]

    seen_ids = set()
    combined_results = []

    for params in attempts:

        if len(combined_results) >= limit:
            break

        try:
            response = requests.get(
                NOMINATIM_URL,
                params=params,
                headers=HEADERS,
                timeout=10
            )

            response.raise_for_status()

            results = response.json()

        except requests.RequestException:
            continue

        for place in results:

            place_id = place.get("place_id")

            if place_id in seen_ids:
                continue

            seen_ids.add(place_id)
            combined_results.append(place)

        if len(combined_results) >= min(limit, 3) and params is attempts[0]:
            break

    return combined_results[:limit]


def geocode_address(address):

    google_result = _google_geocode(address)

    if google_result:
        return google_result

    overrides = _check_landmark_overrides(address)

    if overrides:

        place = overrides[0]

        return {
            "latitude": place["latitude"],
            "longitude": place["longitude"],
            "display_name": place["display_name"]
        }

    results = _nominatim_search(address, limit=1)

    if not results:
        raise ValueError(
            f"Could not find location: {address}"
        )

    return {
        "latitude": float(results[0]["lat"]),
        "longitude": float(results[0]["lon"]),
        "display_name": results[0]["display_name"]
    }


def search_places(query, limit=5):

    if not query or len(query.strip()) < 2:
        return []

    query = query.strip()

    google_results = _google_search_places(query, limit)

    if google_results is not None:
        return google_results

    suggestions = []

    for place in _check_landmark_overrides(query):

        suggestions.append({
            "display_name": place["display_name"],
            "latitude": place["latitude"],
            "longitude": place["longitude"]
        })

    remaining_slots = limit - len(suggestions)

    if remaining_slots > 0:

        results = _nominatim_search(query, limit=remaining_slots)

        known_names = {s["display_name"] for s in suggestions}

        for place in results:

            if place["display_name"] in known_names:
                continue

            suggestions.append({
                "display_name": place["display_name"],
                "latitude": float(place["lat"]),
                "longitude": float(place["lon"])
            })

    return suggestions[:limit]


if __name__ == "__main__":

    location = geocode_address("Majestic")

    print(location)
