# Photogrammetric

A U.S. drone flight planner for standard recreational and Part 107 operations.

## Run locally

From the repository directory, run `python -m http.server 8000 --bind 127.0.0.1` and open [the local planner](http://127.0.0.1:8000).

Upload a WGS 84 GeoJSON Polygon, MultiPolygon, or collection of polygon features. You can also select **Draw area** and click the boundary corners on the map. Enter the takeoff weight and maximum altitude above ground level to build a checklist.

## Coverage

The planner queries [FAA UAS Facility Map grids](https://www.faa.gov/uas/commercial_operators/uas_facility_maps) for intersections with the submitted area. It sends the boundary coordinates to the public FAA ArcGIS service. The map loads Leaflet and OpenStreetMap tiles over the internet.

Use the checklist to verify airspace classification, live restrictions, operating conditions, and takeoff and landing permissions. The planner does not automate these checks or file authorization requests. A facility grid altitude is a planning value and does not grant authorization.
