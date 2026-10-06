from flask import Flask, render_template, request, jsonify
import requests

try:
    from dotenv import load_dotenv
    load_dotenv()
except ImportError:
    # python-dotenv not installed -- app still works, it'll just fall
    # back to the free OSM-based search unless GOOGLE_MAPS_API_KEY is
    # set some other way (e.g. a real environment variable)
    pass

from safest_route import find_safest_route
from geocoding import geocode_address, search_places, GOOGLE_MAPS_API_KEY
from route_safety import analyze_route

app = Flask(__name__)

if GOOGLE_MAPS_API_KEY:
    masked = GOOGLE_MAPS_API_KEY[:8] + "..." + GOOGLE_MAPS_API_KEY[-4:]
    print(f"[SafePath AI] Google Maps API key detected: {masked}")
else:
    print(
        "[SafePath AI] No Google Maps API key found -- "
        "using free OpenStreetMap-based search."
    )


@app.route("/")
def home():
    return render_template("index.html")


@app.route("/autocomplete", methods=["GET"])
def autocomplete():

    try:
        query = request.args.get("q", "").strip()

        suggestions = search_places(query, limit=5)

        return jsonify(suggestions)

    except Exception as error:

        # Fail quietly -- autocomplete is a nice-to-have,
        # it shouldn't break the page if Nominatim hiccups.
        return jsonify([])


@app.route("/find-route", methods=["POST"])
def find_route():

    try:
        data = request.get_json()

        source = data.get("source", "").strip()
        destination = data.get("destination", "").strip()
        mode = data.get("mode", "driving").strip().lower()

        if mode not in ("driving", "walking", "cycling"):
            mode = "driving"

        if not source or not destination:
            return jsonify({
                "error": "Please enter source and destination."
            }), 400

        # Convert addresses into coordinates
        start = geocode_address(source)
        end = geocode_address(destination)

        # Find and analyse route
        result = find_safest_route(
            start["latitude"],
            start["longitude"],
            end["latitude"],
            end["longitude"],
            mode=mode
        )

        # Add resolved location information
        result["source"] = start
        result["destination"] = end

        return jsonify(result)

    except Exception as error:

        return jsonify({
            "error": str(error)
        }), 500



def _parse_traveler_profile(raw_profile):
    """
    Safely parse the optional traveler_profile from the request.
    Any missing/invalid field is just treated as "not provided" --
    this feature should never break the whole request.
    """

    if not raw_profile or not isinstance(raw_profile, dict):
        return None

    profile = {}

    for key in ("age", "experience_years", "group_size"):

        value = raw_profile.get(key)

        if value is None or value == "":
            continue

        try:
            profile[key] = float(value)
        except (ValueError, TypeError):
            continue

    return profile if profile else None


@app.route("/analyze-safety", methods=["POST"])
def analyze_safety():
    """
    Scores a route using our safety model + Bengaluru dataset,
    regardless of where the route itself came from (Google
    Directions, in this case). Expects:
    {
        "points": [[lat, lon], [lat, lon], ...],
        "hour": 14,                          (optional)
        "traveler_profile": {                 (optional)
            "age": 22,
            "experience_years": 1,
            "group_size": 1
        }
    }
    """

    try:
        data = request.get_json()

        raw_points = data.get("points", [])

        if not raw_points:
            return jsonify({"error": "No route points provided."}), 400

        route_points = [
            (float(point[0]), float(point[1]))
            for point in raw_points
        ]

        hour = data.get("hour", None)

        if hour is not None:
            try:
                hour = int(hour)
                if not (0 <= hour <= 23):
                    hour = None
            except (ValueError, TypeError):
                hour = None

        traveler_profile = _parse_traveler_profile(data.get("traveler_profile"))

        result = analyze_route(
            route_points, hour=hour, traveler_profile=traveler_profile
        )

        return jsonify(result)

    except Exception as error:

        return jsonify({
            "error": str(error)
        }), 500


if __name__ == "__main__":
    app.run(debug=True, use_reloader=False)