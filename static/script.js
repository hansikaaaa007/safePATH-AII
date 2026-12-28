// =========================
// GLOBAL STATE
// =========================

const BENGALURU_CENTER = { lat: 12.9716, lng: 77.5946 };

let map = null;
let directionsService = null;
let directionsRenderer = null;
let geocoder = null;
let trafficLayer = null;
let routeStatsInfoWindow = null;

// =========================
// SOS / EMERGENCY SYSTEM
// =========================

let positionHistory = [];
let stationaryAlertShown = false;
let nearestPoliceStation = null;

const STATIONARY_RADIUS_METERS = 50;
const STATIONARY_DURATION_MS = 5 * 60 * 1000; // 5 minutes
const EMERGENCY_CONTACTS_STORAGE_KEY = "safepath_emergency_contacts";
let trafficVisible = false;

let selectedTravelMode = "DRIVING";

let allRoutesData = [];
let selectedRouteNumber = null;
let googleDirectionsResult = null;

let currentLocationMarker = null;

let alternateRouteOverlays = [];
let routeSegmentOverlays = [];

let alertedRiskPointIndices = new Set();
let routeProgressIndex = 0;
let pendingRiskCandidate = null;
let navigationStartTime = null;

// Don't let road-safety alerts fire in the first few minutes of a
// trip -- gives the system a settling-in period (GPS accuracy is
// often worse right when a device starts tracking) and avoids
// alerting the instant navigation starts, even if you begin right
// near a flagged spot.
const ROAD_ALERT_GRACE_PERIOD_MS = 5 * 60 * 1000;
let roadAlertAutoTimer = null;
let speechRecognition = null;

let voiceEnabled = true;
let lastSpokenStepIndex = -1;
let arrivalSpoken = false;

let navigationWatchId = null;
let navigationSteps = [];
let currentStepIndex = 0;
let navigationRoute = null;
let navigationTotalDurationSeconds = 0;
let userMarker = null;

const MODE_MAP = {
    driving: "DRIVING",
    walking: "WALKING",
    cycling: "BICYCLING"
};

const STEP_ARRIVAL_THRESHOLD_METERS = 30;


// =========================
// GOOGLE MAPS INITIALIZATION
// (called automatically by the Google Maps script tag)
// =========================

function initApp() {

    map = new google.maps.Map(document.getElementById("map"), {
        zoom: 12,
        center: BENGALURU_CENTER
    });

    directionsService = new google.maps.DirectionsService();

    directionsRenderer = new google.maps.DirectionsRenderer({
        map: map,
        suppressMarkers: false,
        polylineOptions: {
            strokeOpacity: 0,
            strokeWeight: 1,
            zIndex: 0
        }
    });

    geocoder = new google.maps.Geocoder();

    trafficLayer = new google.maps.TrafficLayer();

    setupAutocomplete("source");
    setupAutocomplete("destination");

}


// =========================
// LIVE TRAFFIC (Google's own real-time traffic data)
// =========================

function toggleTraffic(buttonEl) {

    trafficVisible = !trafficVisible;

    if (trafficVisible) {

        trafficLayer.setMap(map);
        buttonEl.classList.add("active");

    } else {

        trafficLayer.setMap(null);
        buttonEl.classList.remove("active");

    }

}


// =========================
// ADDRESS AUTOCOMPLETE (Google Places -- real "same as Google Maps")
// =========================

function setupAutocomplete(inputId) {

    const input = document.getElementById(inputId);

    const bengaluruBounds = new google.maps.LatLngBounds(
        { lat: 12.75, lng: 77.35 },
        { lat: 13.15, lng: 77.85 }
    );

    const autocomplete = new google.maps.places.Autocomplete(input, {
        componentRestrictions: { country: "in" },
        fields: ["formatted_address", "geometry", "name"]
    });

    // Soft bias towards Bengaluru -- doesn't exclude other cities,
    // just ranks Bengaluru results higher when a search is ambiguous
    autocomplete.setBounds(bengaluruBounds);

    autocomplete.addListener("place_changed", () => {

        const place = autocomplete.getPlace();

        if (!place.geometry) return;

        input.value = place.formatted_address || place.name || input.value;

        input.dataset.lat = place.geometry.location.lat();
        input.dataset.lng = place.geometry.location.lng();

        toggleClearButton(inputId);

    });

}


// =========================
// MODE OF TRAVEL
// =========================

function selectMode(mode, buttonEl) {

    selectedTravelMode = MODE_MAP[mode] || "DRIVING";

    document.querySelectorAll(".mode-btn").forEach(btn => {
        btn.classList.remove("active");
    });

    buttonEl.classList.add("active");

}


// =========================
// TRIP PROFILE (age / experience / group size / travel time)
// Requested by project guide -- personalises the safety assessment
// and lets the traveler plan for a specific time, not just "now".
// =========================

function toggleTripProfile() {

    const section = document.getElementById("tripProfileSection");
    const chevron = document.getElementById("tripProfileChevron");

    const isOpen = section.style.display !== "none";

    section.style.display = isOpen ? "none" : "block";
    chevron.innerText = isOpen ? "▾" : "▴";

}

function toggleCustomTimeInput() {

    const select = document.getElementById("travelTimeSelect");
    const customInput = document.getElementById("customTravelTime");

    customInput.style.display =
        select.value === "custom" ? "block" : "none";

}

function getTravelerProfile() {

    const age = document.getElementById("travelerAge").value;
    const experience = document.getElementById("travelerExperience").value;
    const groupSize = document.getElementById("travelerGroupSize").value;

    const profile = {};

    if (age !== "") profile.age = parseFloat(age);
    if (experience !== "") profile.experience_years = parseFloat(experience);
    if (groupSize !== "") profile.group_size = parseFloat(groupSize);

    return Object.keys(profile).length > 0 ? profile : null;

}

function getEffectiveHour() {

    const select = document.getElementById("travelTimeSelect");

    if (select.value === "now") {
        return new Date().getHours();
    }

    const customTime = document.getElementById("customTravelTime").value;

    if (!customTime) {
        return new Date().getHours();
    }

    return parseInt(customTime.split(":")[0], 10);

}

function getDepartureDate() {

    const select = document.getElementById("travelTimeSelect");

    const now = new Date();

    if (select.value === "now") {
        return now;
    }

    const customTime = document.getElementById("customTravelTime").value;

    if (!customTime) {
        return now;
    }

    const [hours, minutes] = customTime.split(":").map(Number);

    const departure = new Date();
    departure.setHours(hours, minutes, 0, 0);

    return departure;

}

function formatClockTime(date) {

    return date.toLocaleTimeString("en-IN", {
        hour: "numeric",
        minute: "2-digit",
        hour12: true
    });

}


// =========================
// CLEAR (X) BUTTON FOR SEARCH BOXES
// =========================

function toggleClearButton(inputId) {

    const input = document.getElementById(inputId);
    const clearBtn = document.getElementById(inputId + "ClearBtn");

    clearBtn.style.display = input.value.length > 0 ? "block" : "none";

}

function clearInput(inputId) {

    const input = document.getElementById(inputId);
    const clearBtn = document.getElementById(inputId + "ClearBtn");

    input.value = "";
    delete input.dataset.lat;
    delete input.dataset.lng;

    clearBtn.style.display = "none";

    input.focus();

}


// =========================
// CLEAR MAP / RESULTS
// =========================

function clearMap() {

    directionsRenderer.setDirections({ routes: [] });

    alternateRouteOverlays.forEach(overlay => overlay.setMap(null));
    alternateRouteOverlays = [];

    routeSegmentOverlays.forEach(overlay => overlay.setMap(null));
    routeSegmentOverlays = [];

    if (currentLocationMarker) {

        currentLocationMarker.setMap(null);
        currentLocationMarker = null;

    }

    if (userMarker) {

        userMarker.setMap(null);
        userMarker = null;

    }

}


// =========================
// USE CURRENT LOCATION
// =========================

async function getCurrentLocation() {

    if (!navigator.geolocation) {

        alert("Geolocation is not supported on this device/browser.");
        return;
    }

    navigator.geolocation.getCurrentPosition(

        (position) => {

            const lat = position.coords.latitude;
            const lng = position.coords.longitude;

            geocoder.geocode(
                { location: { lat, lng } },
                (results, status) => {

                    const input = document.getElementById("source");

                    if (status === "OK" && results[0]) {
                        input.value = results[0].formatted_address;
                    } else {
                        input.value = `${lat}, ${lng}`;
                    }

                    input.dataset.lat = lat;
                    input.dataset.lng = lng;

                    if (currentLocationMarker) {
                        currentLocationMarker.setMap(null);
                    }

                    currentLocationMarker = new google.maps.Marker({
                        position: { lat, lng },
                        map: map,
                        icon: {
                            path: google.maps.SymbolPath.CIRCLE,
                            scale: 8,
                            fillColor: "#1976d2",
                            fillOpacity: 1,
                            strokeColor: "white",
                            strokeWeight: 2
                        },
                        title: "Your current location"
                    });

                    map.setCenter({ lat, lng });
                    map.setZoom(15);

                }
            );

        },

        (error) => {
            alert("Could not get your location: " + error.message);
        }
    );

}


// =========================
// FIND ROUTE
// =========================

function stripHtml(html) {

    const temp = document.createElement("div");
    temp.innerHTML = html;
    return temp.textContent || temp.innerText || "";

}

function friendlyDirectionsError(status) {

    const messages = {
        ZERO_RESULTS: "No route could be found between these places " +
            "for this travel mode. Try a different mode (Car/Walk/Bike).",
        NOT_FOUND: "One of the addresses couldn't be found. " +
            "Try being more specific.",
        OVER_QUERY_LIMIT: "Too many requests right now -- please wait " +
            "a moment and try again.",
        REQUEST_DENIED: "The map service refused this request " +
            "(check the API key setup).",
        INVALID_REQUEST: "Please enter both a starting point and a " +
            "destination."
    };

    return messages[status] ||
        `Could not find a route (${status}). Please try again.`;

}

async function requestDirectionsForMode(source, destination, travelMode) {

    return new Promise((resolve, reject) => {

        const request = {
            origin: source,
            destination: destination,
            travelMode: google.maps.TravelMode[travelMode],
            provideRouteAlternatives: true,
            region: "in"
        };

        if (travelMode === "DRIVING") {

            request.drivingOptions = {
                departureTime: new Date(),
                trafficModel: "bestguess"
            };

        }

        directionsService.route(
            request,
            (result, status) => {

                if (status === "OK") {
                    resolve(result);
                } else {
                    reject(new Error(status));
                }

            }
        );

    });

}

async function findRoute() {

    const sourceInput = document.getElementById("source");
    const destinationInput = document.getElementById("destination");

    const source = sourceInput.value.trim();
    const destination = destinationInput.value.trim();

    const loading = document.getElementById("loading");
    const resultBox = document.getElementById("result");

    if (!source || !destination) {

        resultBox.innerHTML =
            `<p class="error">Please enter both source and destination.</p>`;

        return;
    }

    loading.innerHTML = "Finding and analysing safer routes...";
    resultBox.innerHTML = "";
    document.getElementById("routeOptions").innerHTML = "";

    clearMap();

    let fallbackNote = "";

    try {

        let directionsResult;

        try {

            directionsResult = await requestDirectionsForMode(
                source, destination, selectedTravelMode
            );

        } catch (firstError) {

            // Google's public Directions API has much weaker
            // dedicated-bike-route coverage in India than the
            // consumer Google Maps app/website does (this is a known,
            // documented gap, not a bug here). If Bike mode comes up
            // empty, fall back to walking directions -- roads are
            // largely shared, so it's a reasonable real approximation
            // -- and say so clearly rather than just showing an error.
            if (
                selectedTravelMode === "BICYCLING" &&
                firstError.message === "ZERO_RESULTS"
            ) {

                directionsResult = await requestDirectionsForMode(
                    source, destination, "WALKING"
                );

                fallbackNote =
                    "Note: Google's dedicated cycling-route data isn't " +
                    "available for this area, so this is shown using " +
                    "walking-route roads as a reasonable approximation " +
                    "for biking.";

            } else {

                throw new Error(
                    friendlyDirectionsError(firstError.message)
                );

            }

        }

        googleDirectionsResult = directionsResult;

        // Score every alternative route using our own safety model
        const scoredRoutes = await Promise.all(
            directionsResult.routes.map((route, index) =>
                scoreGoogleRoute(route, index)
            )
        );

        allRoutesData = scoredRoutes;

        loading.innerHTML = "";

        if (fallbackNote) {

            resultBox.innerHTML =
                `<p class="fallback-note">ℹ️ ${fallbackNote}</p>`;

        }

        directionsRenderer.setDirections(directionsResult);

        renderRouteOptions();

        // Default to GOOGLE'S OWN top recommendation (the route it
        // returns first) -- not our safety pick. This matches what
        // real Google Maps would show you by default. The safer
        // option (if different) is still clearly labelled below, so
        // you can switch to it, but we don't silently substitute a
        // different route than the one Google itself recommends.
        const googleDefaultRoute = scoredRoutes.find(
            r => r.google_route_index === 0
        ) || scoredRoutes[0];

        selectRouteOption(googleDefaultRoute.route_number);

    } catch (error) {

        loading.innerHTML = "";

        resultBox.innerHTML =
            `<p class="error">${error.message}</p>`;

    }

}

async function scoreGoogleRoute(route, index) {

    const leg = route.legs[0];

    const path = route.overview_path;

    // Sample the path so we're not sending hundreds of points for
    // a long route -- every 5th point, always including the last
    const sampledPoints = [];

    for (let i = 0; i < path.length; i += 5) {
        sampledPoints.push([path[i].lat(), path[i].lng()]);
    }

    const lastPoint = path[path.length - 1];
    sampledPoints.push([lastPoint.lat(), lastPoint.lng()]);

    let safetyData = {
        overall_safety_score: null,
        safety_category: "No Data Available",
        alerts: [],
        route_details: []
    };

    try {

        const response = await fetch("/analyze-safety", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                points: sampledPoints,
                hour: getEffectiveHour(),
                traveler_profile: getTravelerProfile()
            })
        });

        const data = await response.json();

        if (!data.error) {
            safetyData = data;
        }

    } catch (error) {
        console.log("Safety analysis failed:", error);
    }

    // Pair each sampled point with its own safety result, in order --
    // used to colour-code the safest route by segment, and to warn
    // during navigation as the user approaches a risky stretch.
    // IMPORTANT: this is only used for COLOUR/DATA lookups -- the
    // actual line drawn on the map always uses the full dense path
    // below, or it cuts corners straight through buildings.
    const safetyPoints = sampledPoints.map((point, i) => ({
        lat: point[0],
        lng: point[1],
        ...(safetyData.route_details[i] || {
            safety_score: null,
            crime_rate: null,
            accident_rate: null,
            out_of_coverage: true,
            night_high_crime_alert: false,
            nearest_reference_area: ""
        })
    }));

    const fullPath = path.map(p => ({ lat: p.lat(), lng: p.lng() }));

    // Use LIVE traffic-adjusted duration when Google provides it
    // (driving mode with departureTime set) instead of the plain
    // free-flow estimate -- this reflects real current congestion,
    // from Google's own live traffic data.
    const durationSeconds = leg.duration_in_traffic
        ? leg.duration_in_traffic.value
        : leg.duration.value;

    return {
        route_number: index + 1,
        google_route_index: index,
        distance_km: Math.round((leg.distance.value / 1000) * 100) / 100,
        duration_minutes: Math.round((durationSeconds / 60) * 100) / 100,
        has_live_traffic: !!leg.duration_in_traffic,
        safety_score: safetyData.overall_safety_score,
        safety_category: safetyData.safety_category,
        average_crime_rate: safetyData.average_crime_rate ?? null,
        average_accident_rate: safetyData.average_accident_rate ?? null,
        points_estimated: safetyData.points_estimated ?? 0,
        points_out_of_coverage: safetyData.points_out_of_coverage ?? 0,
        points_with_night_alert: safetyData.points_with_night_alert ?? 0,
        alerts: safetyData.alerts || [],
        steps: leg.steps,
        bounds: route.bounds,
        safetyPoints: safetyPoints,
        fullPath: fullPath
    };

}

function pickSafestRoute(routes) {

    return routes.reduce((best, route) => {

        const bestScore = best.safety_score ?? -1;
        const routeScore = route.safety_score ?? -1;

        return routeScore > bestScore ? route : best;

    }, routes[0]);

}


// =========================
// MAP DRAWING: each route gets its own clear, meaningful colour
// =========================

// Colours assigned by SAFETY RANK among the routes actually being
// compared right now (not by absolute category) -- so route 1 is
// always green ("safest of these options"), and each other route
// gets a distinct colour, even if several happen to fall in the same
// absolute safety bracket. This is what makes multiple routes
// visually distinguishable at a glance.
const RANK_COLORS = ["#2e7d32", "#f9a825", "#ef6c00", "#c62828"];

function getRankColor(rank) {
    return RANK_COLORS[Math.min(rank, RANK_COLORS.length - 1)];
}

function rankRoutesBySafety(routes) {

    // Routes with no safety data rank last, not first
    return [...routes].sort((a, b) => {

        const scoreA = a.safety_score ?? -1;
        const scoreB = b.safety_score ?? -1;

        return scoreB - scoreA;

    });

}

function buildRouteStatsPopupHtml(route) {

    return `
        <div style="font-family: Inter, sans-serif; min-width: 200px;">
            <div style="font-weight:700; font-size:14px; margin-bottom:6px;">
                Route ${route.route_number}
                (Rank #${route.rank}${route.rank === 1 ? " -- Safest here" : ""})
            </div>
            <div style="font-size:13px; line-height:1.6;">
                📏 ${route.distance_km} km &nbsp;·&nbsp; ⏱️ ${route.duration_minutes} min<br>
                🛡️ Safety: ${route.safety_score !== null ? route.safety_score + "/10" : "N/A"}
                (${route.safety_category})<br>
                🔻 Crime rate: ${route.average_crime_rate !== null ? route.average_crime_rate + "/10" : "N/A"}<br>
                🚧 Accident rate: ${route.average_accident_rate !== null ? route.average_accident_rate + "/10" : "N/A"}
            </div>
        </div>
    `;

}

function drawAllRoutes(selectedRouteNumber) {

    routeSegmentOverlays.forEach(overlay => overlay.setMap(null));
    routeSegmentOverlays = [];

    alternateRouteOverlays.forEach(overlay => overlay.setMap(null));
    alternateRouteOverlays = [];

    if (!routeStatsInfoWindow) {
        routeStatsInfoWindow = new google.maps.InfoWindow();
    }

    const ranked = rankRoutesBySafety(allRoutesData);

    ranked.forEach((route, rank) => {

        route.rankColor = getRankColor(rank);
        route.rank = rank + 1;

        const isSelected = route.route_number === selectedRouteNumber;

        const polyline = new google.maps.Polyline({
            path: route.fullPath,
            strokeColor: route.rankColor,
            strokeOpacity: isSelected ? 0.95 : 0.55,
            strokeWeight: isSelected ? 7 : 5,
            zIndex: isSelected ? 10 : 1,
            map: map
        });

        // Click a route on the map: select it AND show its stats
        // right there, like Google Maps' own route info popups.
        polyline.addListener("click", (event) => {

            selectRouteOption(route.route_number);

            routeStatsInfoWindow.setContent(
                buildRouteStatsPopupHtml(route)
            );
            routeStatsInfoWindow.setPosition(event.latLng);
            routeStatsInfoWindow.open(map);

        });

        if (isSelected) {
            routeSegmentOverlays.push(polyline);
        } else {
            alternateRouteOverlays.push(polyline);
        }

    });

}


// =========================
// ROUTE OPTIONS (multiple choices, like Google Maps)
// =========================

function renderRouteOptions() {

    const container = document.getElementById("routeOptions");

    if (!allRoutesData.length) {

        container.innerHTML = "";
        return;
    }

    const ranked = rankRoutesBySafety(allRoutesData);

    const rankLabels = ["Safest", "2nd safest", "3rd safest", "4th safest"];

    container.innerHTML = `

        <h3 style="margin-top:18px;">Route Options</h3>

        <p style="font-size:12px; color:#666; margin: 4px 0 10px 0;">
            "Google's pick" is what Google Maps itself recommends by
            default. Colours show relative safety ranking among these
            options -- green is safest here, red the least safe.
        </p>

        ${ranked.map((route, rank) => {

            const isSelected = route.route_number === selectedRouteNumber;
            const isGooglePick = route.google_route_index === 0;
            const color = getRankColor(rank);
            const label = rankLabels[Math.min(rank, rankLabels.length - 1)];

            return `

                <div
                    class="route-option-card ${isSelected ? "selected" : ""}"
                    onclick="selectRouteOption(${route.route_number})"
                    style="border-left: 4px solid ${color};"
                >
                    <div class="route-option-top">

                        <span class="route-option-title">
                            <span style="
                                display:inline-block;
                                width:10px;
                                height:10px;
                                border-radius:50%;
                                background:${color};
                                margin-right:7px;
                            "></span>
                            Route ${route.route_number}
                        </span>

                        <span style="display:flex; gap:6px;">

                            ${
                                isGooglePick
                                ? '<span class="route-option-badge" style="background:#5f6368;">📍 Google\'s pick</span>'
                                : ""
                            }

                            <span class="route-option-badge" style="background:${color};">
                                ${label}
                            </span>

                        </span>

                    </div>

                    <div class="route-option-stats">
                        <span class="mono-num">${route.distance_km}</span> km &nbsp;·&nbsp;
                        <span class="mono-num">${route.duration_minutes}</span> min &nbsp;·&nbsp;
                        Safety: <span class="mono-num">${route.safety_score !== null ? route.safety_score + "/10" : "N/A"}</span>
                        <br>
                        🔻 Crime: <span class="mono-num">${route.average_crime_rate !== null ? route.average_crime_rate + "/10" : "N/A"}</span>
                        &nbsp;·&nbsp;
                        🚧 Accident: <span class="mono-num">${route.average_accident_rate !== null ? route.average_accident_rate + "/10" : "N/A"}</span>
                    </div>

                </div>

            `;

        }).join("")}

    `;

}

function selectRouteOption(routeNumber) {

    const route = allRoutesData.find(r => r.route_number === routeNumber);

    if (!route) return;

    selectedRouteNumber = routeNumber;

    directionsRenderer.setRouteIndex(route.google_route_index);

    drawAllRoutes(routeNumber);

    if (route.bounds) {
        map.fitBounds(route.bounds);
    }

    showRouteCard(route);
    renderRouteOptions();

}

function showRouteCard(route) {

    const resultBox = document.getElementById("result");

    const departureDate = getDepartureDate();
    const arrivalDate = new Date(
        departureDate.getTime() + route.duration_minutes * 60000
    );

    const isLeavingNow =
        document.getElementById("travelTimeSelect").value === "now";

    const departureLabel = isLeavingNow
        ? "Leaving now"
        : `Leave by ${formatClockTime(departureDate)}`;

    resultBox.innerHTML = `

        <div class="route-card">

            <div class="eta-banner">
                🕒 ${departureLabel} &nbsp;→&nbsp; Arrive by
                <span class="mono-num">${formatClockTime(arrivalDate)}</span>
            </div>

            <div class="score-block">

                <div class="score">

                    ${
                        route.safety_score !== null
                        ? `${route.safety_score}/10`
                        : "N/A"
                    }

                </div>

                <div class="score-label">${route.safety_category}</div>

            </div>

            <div class="route-stat-grid">

                <div class="route-stat-item">
                    <svg class="route-stat-icon-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 3L3 21M3 3l3 3m12 12l3 3M9 9l1.5 1.5M14 14l1.5 1.5M6 6l1.5 1.5M17 17l1.5 1.5"/></svg>
                    <span class="route-stat-value">${route.distance_km} km</span>
                    <span class="route-stat-caption">Distance</span>
                </div>

                <div class="route-stat-item">
                    <svg class="route-stat-icon-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 3"/></svg>
                    <span class="route-stat-value">${route.duration_minutes} min</span>
                    <span class="route-stat-caption">
                        ${route.has_live_traffic ? "Live traffic" : "Duration"}
                    </span>
                </div>

                <div class="route-stat-item">
                    <svg class="route-stat-icon-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="M12 8v4M12 16h.01"/></svg>
                    <span class="route-stat-value">
                        ${route.average_crime_rate !== null ? route.average_crime_rate + "/10" : "N/A"}
                    </span>
                    <span class="route-stat-caption">Crime rate</span>
                </div>

                <div class="route-stat-item">
                    <svg class="route-stat-icon-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><path d="M12 9v4M12 17h.01"/></svg>
                    <span class="route-stat-value">
                        ${route.average_accident_rate !== null ? route.average_accident_rate + "/10" : "N/A"}
                    </span>
                    <span class="route-stat-caption">Accident rate</span>
                </div>

            </div>

            ${
                (route.points_estimated > 0 || route.points_out_of_coverage > 0 || route.points_with_night_alert > 0)
                ? `<p class="route-facts">
                    📊 ${route.points_with_night_alert > 0 ? `${route.points_with_night_alert} high-risk night stretch(es). ` : ""}
                    ${route.points_estimated > 0 ? `${route.points_estimated} stretch(es) use estimated safety data. ` : ""}
                    ${route.points_out_of_coverage > 0 ? `${route.points_out_of_coverage} stretch(es) have no data (outside Bengaluru).` : ""}
                   </p>`
                : ""
            }

            <div class="alerts-box">

                ${
                    route.alerts && route.alerts.length
                    ?
                    route.alerts
                        .slice(0, 8)
                        .map(alert => `<div class="alert">⚠️ ${alert}</div>`)
                        .join("")
                    :
                    "<p style=\"color:var(--color-text-muted); font-size:13px;\">No major alerts.</p>"
                }

            </div>

            <button class="nav-start-btn" onclick="startNavigation()">
                🧭 Start Navigation
            </button>

        </div>

    `;

}


// =========================
// TURN-BY-TURN NAVIGATION
// =========================

function haversineMeters(lat1, lon1, lat2, lon2) {

    const R = 6371000;
    const toRad = deg => deg * Math.PI / 180;

    const dLat = toRad(lat2 - lat1);
    const dLon = toRad(lon2 - lon1);

    const a =
        Math.sin(dLat / 2) ** 2 +
        Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) *
        Math.sin(dLon / 2) ** 2;

    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));

    return R * c;

}

function startNavigation() {

    const route = allRoutesData.find(
        r => r.route_number === selectedRouteNumber
    );

    if (!route) return;

    // Once you commit to navigating, hide the other route options --
    // matches real Google Maps behaviour.
    alternateRouteOverlays.forEach(overlay => overlay.setMap(null));
    alternateRouteOverlays = [];

    if (routeStatsInfoWindow) {
        routeStatsInfoWindow.close();
    }

    navigationRoute = route;

    navigationSteps = route.steps.map(step => ({
        instruction: stripHtml(step.instructions),
        distance_meters: step.distance.value,
        duration_seconds: step.duration.value,
        maneuver: step.maneuver || "straight",
        latitude: step.end_location.lat(),
        longitude: step.end_location.lng()
    }));

    navigationTotalDurationSeconds = navigationSteps.reduce(
        (sum, step) => sum + step.duration_seconds, 0
    );

    navigationStartTime = Date.now();

    currentStepIndex = 0;

    lastSpokenStepIndex = -1;
    arrivalSpoken = false;

    positionHistory = [];
    stationaryAlertShown = false;

    alertedRiskPointIndices = new Set();
    routeProgressIndex = 0;
    pendingRiskCandidate = null;

    closeRoadAlertModal();

    if (!navigationSteps.length) {

        alert("No turn-by-turn steps available for this route.");
        return;
    }

    if (!navigator.geolocation) {

        alert("Geolocation not supported on this device/browser.");
        return;
    }

    document.getElementById("navigationPanel").classList.add("active");

    updateNavigationPanel(
        navigationSteps[0],
        totalRemainingDistanceKm(0),
        totalRemainingEtaMinutes(0),
        navigationRoute.safety_score,
        0
    );

    speak(navigationSteps[0].instruction);
    lastSpokenStepIndex = 0;

    navigationWatchId = navigator.geolocation.watchPosition(
        handlePositionUpdate,
        handlePositionError,
        {
            enableHighAccuracy: true,
            maximumAge: 1000,
            timeout: 15000
        }
    );

}

function stopNavigation() {

    if (navigationWatchId !== null) {

        navigator.geolocation.clearWatch(navigationWatchId);
        navigationWatchId = null;

    }

    if ("speechSynthesis" in window) {
        window.speechSynthesis.cancel();
    }

    if (userMarker) {

        userMarker.setMap(null);
        userMarker = null;

    }

    document.getElementById("navigationPanel").classList.remove("active");

    closeRoadAlertModal();
    stopVoiceReply();

    navigationSteps = [];
    currentStepIndex = 0;
    navigationRoute = null;
    navigationStartTime = null;

    positionHistory = [];
    stationaryAlertShown = false;
    closeAreYouOkayModal();

    // Back to normal route-comparison view now that navigation ended
    if (allRoutesData.length && selectedRouteNumber !== null) {
        drawAllRoutes(selectedRouteNumber);
    }

}

function totalRemainingDistanceKm(fromStepIndex) {

    const remainingMeters = navigationSteps
        .slice(fromStepIndex)
        .reduce((sum, step) => sum + step.distance_meters, 0);

    return (remainingMeters / 1000).toFixed(1);

}

function totalRemainingEtaMinutes(fromStepIndex) {

    // Sum Google's own per-step time estimates for the remaining
    // steps, rather than assuming uniform speed across the whole
    // route (a plain distance-proportion estimate is inaccurate --
    // it ignores that a highway stretch and a market-lane stretch of
    // the same length take very different amounts of time).
    const remainingSeconds = navigationSteps
        .slice(fromStepIndex)
        .reduce((sum, step) => sum + step.duration_seconds, 0);

    return remainingSeconds / 60;

}

function tripProgressPercent(fromStepIndex) {

    if (!navigationTotalDurationSeconds) return 0;

    const remainingSeconds = navigationSteps
        .slice(fromStepIndex)
        .reduce((sum, step) => sum + step.duration_seconds, 0);

    const completed = navigationTotalDurationSeconds - remainingSeconds;

    return Math.max(
        0,
        Math.min(100, (completed / navigationTotalDurationSeconds) * 100)
    );

}

const MANEUVER_ICONS = {
    "turn-left": "↰", "turn-right": "↱",
    "turn-slight-left": "↖", "turn-slight-right": "↗",
    "turn-sharp-left": "↺", "turn-sharp-right": "↻",
    "uturn-left": "↶", "uturn-right": "↷",
    "merge": "⤳", "fork-left": "↖", "fork-right": "↗",
    "ramp-left": "↖", "ramp-right": "↗",
    "roundabout-left": "↺", "roundabout-right": "↻",
    "straight": "↑", "depart": "↑"
};

function getManeuverIcon(maneuver) {
    return MANEUVER_ICONS[maneuver] || "↑";
}

function updateNavigationPanel(step, remainingKm, etaMinutes, safetyScore, progressPercent) {

    document.getElementById("navManeuverIcon").innerText =
        getManeuverIcon(step.maneuver);

    document.getElementById("navInstruction").innerText = step.instruction;

    document.getElementById("navDistanceToStep").innerText =
        step.distance_meters >= 1000
            ? `${(step.distance_meters / 1000).toFixed(1)} km`
            : `${Math.round(step.distance_meters)} m`;

    document.getElementById("navEta").innerText = Math.round(etaMinutes);
    document.getElementById("navRemainingDistance").innerText = remainingKm;

    document.getElementById("navSafetyBadge").innerText =
        safetyScore !== null ? `${safetyScore}/10` : "N/A";

    document.getElementById("navProgressFill").style.width =
        `${progressPercent}%`;

}

function handlePositionUpdate(position) {

    const lat = position.coords.latitude;
    const lng = position.coords.longitude;

    if (userMarker) {

        userMarker.setPosition({ lat, lng });

    } else {

        userMarker = new google.maps.Marker({
            position: { lat, lng },
            map: map,
            icon: {
                path: google.maps.SymbolPath.CIRCLE,
                scale: 8,
                fillColor: "#1976d2",
                fillOpacity: 1,
                strokeColor: "white",
                strokeWeight: 3
            }
        });

    }

    map.setCenter({ lat, lng });
    map.setZoom(17);

    checkRiskAhead(lat, lng);
    checkStationaryStatus(lat, lng);

    if (currentStepIndex >= navigationSteps.length) return;

    const step = navigationSteps[currentStepIndex];

    const distanceToManeuver = haversineMeters(
        lat, lng,
        step.latitude, step.longitude
    );

    if (
        distanceToManeuver < STEP_ARRIVAL_THRESHOLD_METERS &&
        currentStepIndex < navigationSteps.length - 1
    ) {

        currentStepIndex += 1;

    }

    if (currentStepIndex >= navigationSteps.length - 1 &&
        distanceToManeuver < STEP_ARRIVAL_THRESHOLD_METERS) {

        document.getElementById("navInstruction").innerText =
            "You have arrived at your destination";

        document.getElementById("navDistanceToStep").innerText = "";

        if (!arrivalSpoken) {
            speak("You have arrived at your destination");
            arrivalSpoken = true;
        }

        return;
    }

    const remainingKm = totalRemainingDistanceKm(currentStepIndex);

    const estimatedEta = totalRemainingEtaMinutes(currentStepIndex);

    const progressPercent = tripProgressPercent(currentStepIndex);

    if (currentStepIndex !== lastSpokenStepIndex) {

        speak(navigationSteps[currentStepIndex].instruction);
        lastSpokenStepIndex = currentStepIndex;

    }

    updateNavigationPanel(
        navigationSteps[currentStepIndex],
        remainingKm,
        estimatedEta,
        navigationRoute.safety_score,
        progressPercent
    );

}

function handlePositionError(error) {

    console.log("Navigation location error:", error.message);

}


// =========================
// VOICE GUIDANCE (browser built-in, free, no API key)
// =========================

// Road-name abbreviations that read badly out loud otherwise
// ("MG Rd" -> "M G Rd" spoken letter-by-letter with "rd" mumbled).
// Applied to everything spoken, not just navigation instructions --
// this is the one place all voice output passes through.
const SPEECH_ABBREVIATIONS = [
    [/\bRd\.?\b/g, "Road"],
    [/\bSt\.?\b/g, "Street"],
    [/\bAve\.?\b/g, "Avenue"],
    [/\bBlvd\.?\b/g, "Boulevard"],
    [/\bLn\.?\b/g, "Lane"],
    [/\bHwy\.?\b/g, "Highway"],
    [/\bJn\.?\b/g, "Junction"],
    [/\bXing\b/g, "Crossing"],
    [/\bDr\.?\b/g, "Drive"],
    [/\bCt\.?\b/g, "Court"],
    [/\bPl\.?\b/g, "Place"],
    [/\bSq\.?\b/g, "Square"],
    [/\bTer\.?\b/g, "Terrace"],
    [/\bN\b/g, "North"],
    [/\bS\b/g, "South"],
    [/\bE\b/g, "East"],
    [/\bW\b/g, "West"]
];

function cleanTextForSpeech(text) {

    let cleaned = text;

    SPEECH_ABBREVIATIONS.forEach(([pattern, replacement]) => {
        cleaned = cleaned.replace(pattern, replacement);
    });

    return cleaned;

}

function speak(text) {

    if (!voiceEnabled) return;

    if (!("speechSynthesis" in window)) return;

    // Cancel anything mid-sentence so instructions don't pile up
    window.speechSynthesis.cancel();

    const utterance = new SpeechSynthesisUtterance(cleanTextForSpeech(text));
    utterance.rate = 0.98;
    utterance.pitch = 1.03;

    // Prefer a higher-quality voice if the browser/OS offers one --
    // "Google" voices (Chrome) and "Natural"/"Online" voices (Edge)
    // sound noticeably less robotic than the default system voice
    const voices = window.speechSynthesis.getVoices();

    const preferredVoice = voices.find(v =>
        v.lang.startsWith("en") &&
        (v.name.includes("Google") || v.name.includes("Natural") || v.name.includes("Online"))
    );

    if (preferredVoice) {
        utterance.voice = preferredVoice;
    }

    window.speechSynthesis.speak(utterance);

}

const VOICE_ICON_ON =
    '<svg viewBox="0 0 24 24" fill="none" stroke="white" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="18" height="18"><path d="M11 5L6 9H2v6h4l5 4V5z"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14M15.54 8.46a5 5 0 0 1 0 7.07"/></svg>';

const VOICE_ICON_OFF =
    '<svg viewBox="0 0 24 24" fill="none" stroke="white" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="18" height="18"><path d="M11 5L6 9H2v6h4l5 4V5z"/><path d="M23 9l-6 6M17 9l6 6"/></svg>';

function toggleVoice() {

    voiceEnabled = !voiceEnabled;

    const button = document.getElementById("navVoiceToggle");

    if (voiceEnabled) {

        button.innerHTML = VOICE_ICON_ON;
        button.classList.remove("muted");

    } else {

        window.speechSynthesis.cancel();
        button.innerHTML = VOICE_ICON_OFF;
        button.classList.add("muted");

    }

}


// =========================
// LIVE RISK-AHEAD WARNINGS DURING NAVIGATION
// =========================

// How close (meters) you need to be before we warn about a risky
// spot -- tightened further so this reads as "the road you're on
// right now", not a nearby-but-different street.
const RISK_LOOKAHEAD_METERS = 150;

// How many safety samples ahead of your current route progress to
// check -- we only ever look a short distance ahead of where you
// actually are along the route (never scan the whole route by raw
// distance, which can false-match a parallel road).
const RISK_FORWARD_WINDOW_SAMPLES = 8;

// Require the SAME risky point to be the closest match across this
// many consecutive GPS updates before alerting -- this is the fix
// for "alerting about some other area": a single noisy/jumpy GPS
// reading can no longer trigger an alert on its own.
const RISK_CONFIRMATION_TICKS = 2;

function findNearestRouteSampleIndex(userLat, userLng, points) {

    let nearestIndex = 0;
    let nearestDistance = Infinity;

    points.forEach((point, i) => {

        const distance = haversineMeters(
            userLat, userLng,
            point.lat, point.lng
        );

        if (distance < nearestDistance) {
            nearestDistance = distance;
            nearestIndex = i;
        }

    });

    return nearestIndex;

}

function checkRiskAhead(userLat, userLng) {

    if (!navigationRoute || !navigationRoute.safetyPoints) return;

    // Grace period: no road-safety alerts in the first 5 minutes
    if (
        navigationStartTime &&
        Date.now() - navigationStartTime < ROAD_ALERT_GRACE_PERIOD_MS
    ) {
        return;
    }

    const points = navigationRoute.safetyPoints;

    // Where are you actually on the route right now?
    const nearestIndex = findNearestRouteSampleIndex(
        userLat, userLng, points
    );

    // Track how far you've progressed so we never re-check points
    // behind you (progress only moves forward along a route)
    routeProgressIndex = Math.max(routeProgressIndex, nearestIndex);

    const windowEnd = Math.min(
        points.length,
        routeProgressIndex + RISK_FORWARD_WINDOW_SAMPLES
    );

    let candidateIndex = null;

    for (let i = routeProgressIndex; i < windowEnd; i++) {

        if (alertedRiskPointIndices.has(i)) continue;

        const point = points[i];

        if (point.out_of_coverage) continue;

        const isHighCrime = point.crime_rate !== null && point.crime_rate >= 7;
        const isNightHighCrime = point.night_high_crime_alert === true;
        const isAccidentProne =
            point.accident_rate !== null && point.accident_rate >= 7;

        if (!isHighCrime && !isNightHighCrime && !isAccidentProne) continue;

        const distance = haversineMeters(
            userLat, userLng,
            point.lat, point.lng
        );

        if (distance > RISK_LOOKAHEAD_METERS) continue;

        candidateIndex = i;
        break;

    }

    if (candidateIndex === null) {

        pendingRiskCandidate = null;
        return;

    }

    // Same candidate seen again -> increment confirmation count.
    // Different candidate (or a fresh one) -> restart the count.
    if (pendingRiskCandidate && pendingRiskCandidate.index === candidateIndex) {

        pendingRiskCandidate.confirmCount += 1;

    } else {

        pendingRiskCandidate = { index: candidateIndex, confirmCount: 1 };

    }

    if (pendingRiskCandidate.confirmCount >= RISK_CONFIRMATION_TICKS) {

        triggerRoadAlert(points[candidateIndex]);

        alertedRiskPointIndices.add(candidateIndex);
        pendingRiskCandidate = null;

    }

}


// =========================
// EMERGENCY CONTACTS (stored on this device only)
// =========================

function loadEmergencyContacts() {

    try {

        const raw = localStorage.getItem(EMERGENCY_CONTACTS_STORAGE_KEY);
        return raw ? JSON.parse(raw) : [];

    } catch (error) {

        console.log("Could not load emergency contacts:", error);
        return [];

    }

}

function saveEmergencyContacts(contacts) {

    try {

        localStorage.setItem(
            EMERGENCY_CONTACTS_STORAGE_KEY,
            JSON.stringify(contacts)
        );

    } catch (error) {

        console.log("Could not save emergency contacts:", error);

    }

}

function renderEmergencyContacts() {

    const contacts = loadEmergencyContacts();
    const listEl = document.getElementById("emergencyContactsList");
    const actionListEl = document.getElementById("sosContactActions");

    if (!contacts.length) {

        listEl.innerHTML =
            `<p class="sos-empty-note">No emergency contacts added yet.</p>`;

        actionListEl.innerHTML =
            `<p class="sos-empty-note">Add a contact above to enable one-tap alerts.</p>`;

        return;
    }

    listEl.innerHTML = contacts.map((contact, index) => `

        <div class="emergency-contact-row">
            <div>
                <div class="emergency-contact-name">${contact.name}</div>
                <div class="emergency-contact-phone">${contact.phone}</div>
            </div>
            <button
                type="button"
                class="emergency-contact-delete"
                onclick="deleteEmergencyContact(${index})"
            >✕</button>
        </div>

    `).join("");

    actionListEl.innerHTML = contacts.map(contact => `

        <div class="emergency-contact-row">
            <div>
                <div class="emergency-contact-name">${contact.name}</div>
                <div class="emergency-contact-phone">${contact.phone}</div>
            </div>
            <div style="display:flex; gap:6px;">
                <a class="sos-mini-btn" href="tel:${contact.phone}">📞 Call</a>
                <a class="sos-mini-btn" href="#" onclick="sendLocationSms('${contact.phone}'); return false;">📍 Send location</a>
            </div>
        </div>

    `).join("");

}

function addEmergencyContact() {

    const nameInput = document.getElementById("newContactName");
    const phoneInput = document.getElementById("newContactPhone");

    const name = nameInput.value.trim();
    const phone = phoneInput.value.trim();

    if (!name || !phone) {

        alert("Please enter both a name and phone number.");
        return;
    }

    const contacts = loadEmergencyContacts();
    contacts.push({ name, phone });
    saveEmergencyContacts(contacts);

    nameInput.value = "";
    phoneInput.value = "";

    renderEmergencyContacts();

}

function deleteEmergencyContact(index) {

    const contacts = loadEmergencyContacts();
    contacts.splice(index, 1);
    saveEmergencyContacts(contacts);

    renderEmergencyContacts();

}


// =========================
// SOS PANEL (manage contacts + emergency actions)
// =========================

function openSosPanel() {

    renderEmergencyContacts();
    document.getElementById("sosPanel").classList.add("active");

    document.getElementById("sosPoliceStation").innerHTML =
        `<p class="sos-empty-note">Looking for the nearest station...</p>`;

    // If we're already navigating, we have a live position -- use it
    if (userMarker) {

        const pos = userMarker.getPosition();
        findNearestPoliceStation(pos.lat(), pos.lng());
        return;

    }

    // Otherwise (the common case -- SOS works anytime, not just
    // mid-navigation), request a fresh one-time location fix
    if (navigator.geolocation) {

        navigator.geolocation.getCurrentPosition(

            (position) => {

                findNearestPoliceStation(
                    position.coords.latitude,
                    position.coords.longitude
                );

            },

            () => {

                document.getElementById("sosPoliceStation").innerHTML = `
                    <p class="sos-empty-note">
                        Couldn't access your location. Use the national
                        emergency numbers above instead.
                    </p>
                `;

            }
        );

    } else {

        document.getElementById("sosPoliceStation").innerHTML = `
            <p class="sos-empty-note">
                Location isn't available on this device. Use the
                national emergency numbers above instead.
            </p>
        `;

    }

}

function closeSosPanel() {

    document.getElementById("sosPanel").classList.remove("active");

}

function buildLocationShareText(lat, lng) {

    return (
        "I might need help. My current location: " +
        `https://www.google.com/maps?q=${lat},${lng}`
    );

}

function sendLocationSms(phone) {

    // sms: URI scheme -- opens the device's own messaging app with
    // the message pre-filled; the actual send is a manual tap by
    // design (we can't silently send SMS from a browser, and
    // shouldn't pretend to)
    const openSms = (lat, lng) => {

        const message = buildLocationShareText(lat, lng);

        window.location.href =
            `sms:${phone}?body=${encodeURIComponent(message)}`;

    };

    // Used only if a fresh GPS fix fails. Never send a made-up
    // location: fall back to the navigation position, or say so
    const onFailure = () => {

        if (userMarker) {

            const pos = userMarker.getPosition();
            openSms(pos.lat(), pos.lng());

        } else {

            alert(
                "Couldn't get your location. Turn on GPS, allow location " +
                "access and try again, or call your contact."
            );

        }

    };

    if (!navigator.geolocation) {

        onFailure();
        return;

    }

    // Ask for the device's position at the moment of sending
    navigator.geolocation.getCurrentPosition(
        (position) => openSms(
            position.coords.latitude,
            position.coords.longitude
        ),
        onFailure,
        { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 }
    );

}


// =========================
// NEAREST POLICE STATION (Google Places Nearby Search)
// =========================

function findNearestPoliceStation(lat, lng) {

    const placesService = new google.maps.places.PlacesService(map);

    // IMPORTANT: rankBy DISTANCE (not the default PROMINENCE) is
    // what makes this return the actually-nearest station. Without
    // this, Google ranks by a mix of distance AND how well-known/
    // reviewed a place is, which can return a more "popular" but
    // farther station instead of the literal closest one. radius
    // and rankBy:DISTANCE cannot be used together, so radius is
    // intentionally omitted here.
    placesService.nearbySearch(
        {
            location: { lat, lng },
            rankBy: google.maps.places.RankBy.DISTANCE,
            type: "police"
        },
        (results, status) => {

            const resultBox = document.getElementById("sosPoliceStation");

            if (
                status !== google.maps.places.PlacesServiceStatus.OK ||
                !results.length
            ) {

                resultBox.innerHTML = `
                    <p class="sos-empty-note">
                        Couldn't locate a nearby police station right now.
                        Use the national emergency number instead.
                    </p>
                `;

                nearestPoliceStation = null;

                return;
            }

            const nearest = results[0];

            nearestPoliceStation = nearest;

            const distanceMeters = haversineMeters(
                lat, lng,
                nearest.geometry.location.lat(),
                nearest.geometry.location.lng()
            );

            const distanceLabel = distanceMeters >= 1000
                ? `${(distanceMeters / 1000).toFixed(1)} km away`
                : `${Math.round(distanceMeters)} m away`;

            placesService.getDetails(
                {
                    placeId: nearest.place_id,
                    fields: ["name", "formatted_phone_number", "vicinity"]
                },
                (details, detailStatus) => {

                    const phone =
                        detailStatus === google.maps.places.PlacesServiceStatus.OK &&
                        details.formatted_phone_number
                            ? details.formatted_phone_number
                            : null;

                    resultBox.innerHTML = `
                        <div class="emergency-contact-row">
                            <div>
                                <div class="emergency-contact-name">
                                    🚓 ${nearest.name}
                                </div>
                                <div class="emergency-contact-phone">
                                    ${nearest.vicinity || ""} &middot; ${distanceLabel}
                                </div>
                            </div>
                            <div style="display:flex; gap:6px;">
                                ${
                                    phone
                                    ? `<a class="sos-mini-btn" href="tel:${phone}">📞 Call</a>`
                                    : ""
                                }
                                <a
                                    class="sos-mini-btn"
                                    href="https://www.google.com/maps/dir/?api=1&destination=${nearest.geometry.location.lat()},${nearest.geometry.location.lng()}"
                                    target="_blank"
                                >🧭 Directions</a>
                            </div>
                        </div>
                    `;

                }
            );

        }
    );

}


// =========================
// "ARE YOU OKAY?" -- automatic stationary detection
// (like Uber/Ola's trip safety check)
// =========================

function checkStationaryStatus(lat, lng) {

    const now = Date.now();

    positionHistory.push({ lat, lng, time: now });

    // Keep only the last 5 minutes of position history
    positionHistory = positionHistory.filter(
        p => now - p.time <= STATIONARY_DURATION_MS
    );

    if (stationaryAlertShown) return;

    // Need at least 5 minutes of continuous history before judging
    const oldestPoint = positionHistory[0];

    if (!oldestPoint || (now - oldestPoint.time) < STATIONARY_DURATION_MS) {
        return;
    }

    // Stationary = every point in the last 5 minutes stayed within
    // a small radius of the current position
    const isStationary = positionHistory.every(p =>
        haversineMeters(lat, lng, p.lat, p.lng) <= STATIONARY_RADIUS_METERS
    );

    if (isStationary) {

        stationaryAlertShown = true;
        showAreYouOkayModal();

    }

}

function showAreYouOkayModal() {

    document.getElementById("areYouOkayModal").classList.add("active");

    speak("You've been stationary for a while. Is everything okay?");

}

function closeAreYouOkayModal() {

    document.getElementById("areYouOkayModal").classList.remove("active");

}

function respondJustTraffic() {

    closeAreYouOkayModal();

    // Give it a fresh 5-minute window before asking again, in case
    // it's genuinely a long jam
    positionHistory = [];
    stationaryAlertShown = false;

}

function respondNeedHelp() {

    closeAreYouOkayModal();
    openSosPanel();

}


// =========================
// INTERACTIVE ROAD-SAFETY ALERTS
// A friend checking in as you enter a genuinely risky stretch --
// not just a passive banner. Speaks the warning, then waits for a
// reply via buttons, typed text, or voice.
// =========================

function buildFriendlyRoadAlertMessage(point) {

    const area = point.nearest_reference_area || "this area";
    const modeWord = selectedTravelMode === "WALKING" ? "walking" : "on this road";

    if (point.night_high_crime_alert) {

        return {
            text: `Hey, heads up -- it's late and ${area} has had some safety ` +
                `concerns at night, especially ${modeWord}. Are you doing okay, ` +
                `or would it help to connect with someone?`,
            tone: "crime-night"
        };

    }

    if (point.crime_rate !== null && point.crime_rate >= 7) {

        return {
            text: `Just so you know -- ${area} has had some crime reports. ` +
                `Stay aware of your surroundings. You good?`,
            tone: "crime"
        };

    }

    if (point.accident_rate !== null && point.accident_rate >= 7) {

        return {
            text: `Heads up -- this stretch near ${area} has actually seen a ` +
                `number of real accidents. Mind slowing down and staying alert, ` +
                `especially ${modeWord}? Everything okay?`,
            tone: "accident"
        };

    }

    return {
        text: `Just a heads up on the road ahead near ${area} -- stay safe. ` +
            `Everything okay?`,
        tone: "general"
    };

}

function triggerRoadAlert(point) {

    const alertData = buildFriendlyRoadAlertMessage(point);

    document.getElementById("roadAlertMessage").innerText = alertData.text;
    document.getElementById("roadAlertReplyText").value = "";
    document.getElementById("roadAlertVoiceStatus").innerText = "";

    document.getElementById("roadAlertModal").classList.add("active");

    speak(alertData.text);

    // Don't let this block the trip forever if there's no reply --
    // auto-dismiss warmly after 20 seconds
    if (roadAlertAutoTimer) clearTimeout(roadAlertAutoTimer);

    roadAlertAutoTimer = setTimeout(() => {

        closeRoadAlertModal();

    }, 20000);

}

function closeRoadAlertModal() {

    document.getElementById("roadAlertModal").classList.remove("active");

    if (roadAlertAutoTimer) {
        clearTimeout(roadAlertAutoTimer);
        roadAlertAutoTimer = null;
    }

    stopVoiceReply();

}

function classifyRoadAlertReply(text) {

    const lower = text.toLowerCase();

    const helpWords = [
        "help", "no", "not okay", "scared", "unsafe", "worried",
        "afraid", "problem", "emergency"
    ];

    const okayWords = [
        "yes", "ok", "okay", "fine", "safe", "alert", "continue",
        "good", "i'm good", "im good", "all good"
    ];

    if (helpWords.some(word => lower.includes(word))) return "help";
    if (okayWords.some(word => lower.includes(word))) return "okay";

    return "unclear";

}

function respondRoadAlert(text) {

    const result = classifyRoadAlertReply(text);

    closeRoadAlertModal();

    if (result === "help") {

        speak("Okay, let's get you help.");
        openSosPanel();

    } else if (result === "okay") {

        speak("Good to hear. Stay safe out there.");

    } else {

        speak("Got it. Stay safe, and let me know if you need anything.");

    }

}

function respondRoadAlertButton(isOkay) {

    respondRoadAlert(isOkay ? "yes I'm okay" : "no I need help");

}

function respondRoadAlertTyped() {

    const text = document.getElementById("roadAlertReplyText").value.trim();

    if (!text) return;

    respondRoadAlert(text);

}

function startVoiceReply() {

    const SpeechRecognitionAPI =
        window.SpeechRecognition || window.webkitSpeechRecognition;

    const statusEl = document.getElementById("roadAlertVoiceStatus");

    if (!SpeechRecognitionAPI) {

        statusEl.innerText =
            "Voice reply isn't supported in this browser -- try typing instead.";
        return;

    }

    speechRecognition = new SpeechRecognitionAPI();
    speechRecognition.lang = "en-IN";
    speechRecognition.interimResults = false;
    speechRecognition.maxAlternatives = 1;

    statusEl.innerText = "🎤 Listening...";

    speechRecognition.onresult = (event) => {

        const transcript = event.results[0][0].transcript;

        document.getElementById("roadAlertReplyText").value = transcript;
        statusEl.innerText = `Heard: "${transcript}"`;

        respondRoadAlert(transcript);

    };

    speechRecognition.onerror = () => {

        statusEl.innerText = "Didn't catch that -- try typing instead.";

    };

    speechRecognition.onend = () => {

        speechRecognition = null;

    };

    speechRecognition.start();

}

function stopVoiceReply() {

    if (speechRecognition) {

        speechRecognition.abort();
        speechRecognition = null;

    }

}


// =========================
// EXPLORE ASSISTANT -- restaurants, cafes, places, ideas,
// and safety rerouting on request.
// Powered entirely by Google Places + Directions APIs (already
// integrated, no new API key or billing needed). Place suggestions
// use keyword matching (not full conversational AI); rerouting is a
// real, working action, not just a suggestion.
// =========================

let assistantHasGreeted = false;
let assistantLastLocation = null;

const PLACE_TYPE_KEYWORDS = [
    { type: "restaurant", words: ["restaurant", "food", "eat", "dinner", "lunch", "breakfast", "biryani", "dosa"] },
    { type: "cafe", words: ["cafe", "coffee", "tea"] },
    { type: "bar", words: ["bar", "pub", "drinks", "brewery"] },
    { type: "lodging", words: ["hotel", "stay", "lodge", "accommodation"] },
    { type: "hospital", words: ["hospital", "clinic", "doctor", "emergency room"] },
    { type: "pharmacy", words: ["pharmacy", "medicine", "chemist", "medical store"] },
    { type: "atm", words: ["atm", "cash", "withdraw"] },
    { type: "bank", words: ["bank"] },
    { type: "park", words: ["park", "garden", "green space"] },
    { type: "shopping_mall", words: ["mall", "shopping", "shop"] },
    { type: "gas_station", words: ["petrol", "fuel", "gas station", "pump"] },
    { type: "tourist_attraction", words: ["things to do", "attraction", "tourist", "sightseeing", "visit"] },
    { type: "gym", words: ["gym", "fitness", "workout"] },
    { type: "movie_theater", words: ["movie", "cinema", "theatre", "theater"] }
];

// Any of these in a message triggers a REROUTE, not a place search --
// checked first, since safety takes priority over suggestions.
const REROUTE_KEYWORDS = [
    "unsafe", "scared", "afraid", "reroute", "re-route", "different route",
    "another route", "another way", "different way", "change route",
    "avoid this road", "avoid this route", "problem on this road",
    "road problem", "not safe", "feel unsafe", "help me find another way"
];

function isRerouteRequest(message) {

    const lower = message.toLowerCase();
    return REROUTE_KEYWORDS.some(word => lower.includes(word));

}

function detectPlaceType(message) {

    const lower = message.toLowerCase();

    for (const entry of PLACE_TYPE_KEYWORDS) {

        if (entry.words.some(word => lower.includes(word))) {
            return entry.type;
        }

    }

    return null;

}

function openAssistantPanel() {

    document.getElementById("assistantPanel").classList.add("active");

    if (!assistantHasGreeted) {

        addAssistantMessage(
            "bot",
            "Hi! I can help you find restaurants, cafes, ATMs, things to do, " +
            "and more nearby. If a route ever feels unsafe, just tell me " +
            "\u2014 say \"reroute me\" and I'll find you a safer path right away."
        );

        assistantHasGreeted = true;

    }

}

function closeAssistantPanel() {

    document.getElementById("assistantPanel").classList.remove("active");

}

function addAssistantMessage(sender, text) {

    const container = document.getElementById("assistantMessages");

    const bubble = document.createElement("div");
    bubble.className = `assistant-bubble assistant-bubble-${sender}`;
    bubble.innerText = text;

    container.appendChild(bubble);
    container.scrollTop = container.scrollHeight;

    return bubble;

}

function addAssistantResultsCard(places) {

    const container = document.getElementById("assistantMessages");

    const wrapper = document.createElement("div");
    wrapper.className = "assistant-bubble assistant-bubble-bot assistant-results";

    wrapper.innerHTML = places.map(place => {

        const rating = place.rating
            ? `⭐ ${place.rating} (${place.user_ratings_total || 0})`
            : "No rating yet";

        const lat = place.geometry.location.lat();
        const lng = place.geometry.location.lng();

        return `
            <div class="assistant-place-card">
                <div class="assistant-place-name">${place.name}</div>
                <div class="assistant-place-meta">${rating} &middot; ${place.vicinity || ""}</div>
                <a
                    class="sos-mini-btn"
                    href="https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}"
                    target="_blank"
                >🧭 Directions</a>
            </div>
        `;

    }).join("");

    container.appendChild(wrapper);
    container.scrollTop = container.scrollHeight;

}

function getAssistantSearchLocation() {

    return new Promise((resolve) => {

        // Prefer your live navigation position if you're mid-trip
        if (userMarker) {

            const pos = userMarker.getPosition();
            resolve({ lat: pos.lat(), lng: pos.lng() });
            return;

        }

        // Never make up a location: use the last real fix, or null
        if (!navigator.geolocation) {
            resolve(assistantLastLocation);
            return;
        }

        navigator.geolocation.getCurrentPosition(

            (position) => {

                assistantLastLocation = {
                    lat: position.coords.latitude,
                    lng: position.coords.longitude
                };

                resolve(assistantLastLocation);

            },

            () => resolve(assistantLastLocation),

            { enableHighAccuracy: true, timeout: 10000, maximumAge: 30000 }
        );

    });

}

async function sendAssistantQuickQuery(text) {

    document.getElementById("assistantInput").value = text;
    sendAssistantMessage();

}

async function sendAssistantMessage() {

    const input = document.getElementById("assistantInput");
    const message = input.value.trim();

    if (!message) return;

    addAssistantMessage("user", message);
    input.value = "";

    if (isRerouteRequest(message)) {

        await handleAssistantReroute();
        return;

    }

    const placeType = detectPlaceType(message);

    const thinkingBubble = addAssistantMessage("bot", "Looking that up...");

    const location = await getAssistantSearchLocation();

    if (!location) {

        thinkingBubble.remove();

        addAssistantMessage(
            "bot",
            "I couldn't get your location. Turn on GPS, allow location " +
            "access and ask me again."
        );

        return;

    }

    const placesService = new google.maps.places.PlacesService(map);

    const handleResults = (results, status) => {

        thinkingBubble.remove();

        if (status !== google.maps.places.PlacesServiceStatus.OK || !results.length) {

            addAssistantMessage(
                "bot",
                "I couldn't find anything for that nearby. Try rephrasing, " +
                "e.g. \"cafes near me\" or \"pharmacy nearby\"."
            );

            return;

        }

        addAssistantMessage("bot", "Here's what I found nearby:");
        addAssistantResultsCard(results.slice(0, 5));

    };

    if (placeType) {

        placesService.nearbySearch(
            { location, radius: 3000, type: placeType },
            handleResults
        );

    } else {

        placesService.textSearch(
            { query: message, location, radius: 3000 },
            handleResults
        );

    }

}


// =========================
// REROUTE WHEN UNSAFE
// A real, working reroute action -- not just a suggestion. Finds a
// fresh set of routes from your CURRENT position to the original
// destination, and switches to the SAFEST one found (not Google's
// default pick, since the whole point here is safety over speed).
// =========================

async function handleAssistantReroute() {

    const destinationInput = document.getElementById("destination");
    const destinationText = destinationInput.value.trim();

    if (!destinationText) {

        addAssistantMessage(
            "bot",
            "I don't have a destination to reroute to yet -- search a " +
            "route first, then I can reroute you if needed."
        );

        return;

    }

    const thinkingBubble = addAssistantMessage(
        "bot",
        "Got it -- finding you a safer route from where you are now..."
    );

    speak("Okay, let's find you a safer route.");

    try {

        // Reroute FROM your current live position, not the original
        // starting point -- this is what makes it a real reroute
        const currentPosition = await getAssistantSearchLocation();

        if (!currentPosition) {

            thinkingBubble.remove();

            addAssistantMessage(
                "bot",
                "I couldn't get your location, so I can't reroute. Allow " +
                "location access and try again. If you're in immediate " +
                "danger, use the SOS button."
            );

            return;

        }

        let directionsResult;

        try {

            directionsResult = await requestDirectionsForMode(
                currentPosition, destinationText, selectedTravelMode
            );

        } catch (firstError) {

            if (
                selectedTravelMode === "BICYCLING" &&
                firstError.message === "ZERO_RESULTS"
            ) {

                directionsResult = await requestDirectionsForMode(
                    currentPosition, destinationText, "WALKING"
                );

            } else {

                throw firstError;

            }

        }

        const scoredRoutes = await Promise.all(
            directionsResult.routes.map((route, index) =>
                scoreGoogleRoute(route, index)
            )
        );

        allRoutesData = scoredRoutes;
        googleDirectionsResult = directionsResult;

        thinkingBubble.remove();

        directionsRenderer.setDirections(directionsResult);

        renderRouteOptions();

        // Deliberately pick the SAFEST option here, not Google's
        // default -- the user explicitly asked to prioritise safety
        const saferRoute = pickSafestRoute(scoredRoutes);

        selectRouteOption(saferRoute.route_number);

        addAssistantMessage(
            "bot",
            `Rerouted. New route: ${saferRoute.distance_km} km, ` +
            `${saferRoute.duration_minutes} min, safety ` +
            `${saferRoute.safety_score !== null ? saferRoute.safety_score + "/10" : "N/A"} ` +
            `(${saferRoute.safety_category}).`
        );

        // If you're actively navigating, seamlessly continue
        // navigation on the new, safer route instead of the old one
        if (navigationRoute) {

            stopNavigation();
            startNavigation();

        }

        closeAssistantPanel();

    } catch (error) {

        thinkingBubble.remove();

        addAssistantMessage(
            "bot",
            "I couldn't find an alternate route right now. If you're in " +
            "immediate danger, please use the SOS button instead."
        );

    }

}
