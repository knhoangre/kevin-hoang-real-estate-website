# Roads data

The files in `t/` and `major.json` hold the drivable roads in and around
Massachusetts as a routing graph: where roads meet, the length of each road
between those points, a free-flow time, whether it is one-way, and its shape.
kevinhoang.co uses them to work out road miles and draw the route between a
home and a place a client has saved. The release they were made from is named
in `index.json`.

Contains information from **OpenStreetMap**, © OpenStreetMap contributors,
which is made available under the **Open Database License (ODbL) 1.0**,
https://opendatacommons.org/licenses/odbl/1-0/ — through the **Overture Maps
Foundation**'s transportation data (overturemaps.org), which carries the same
licence.

These files are a database derived from that data, and they are themselves
made available under the Open Database License 1.0. Any rights in individual
contents of the database are licensed under the Database Contents License,
https://opendatacommons.org/licenses/dbcl/1-0/.

Changes made here: only motorways, trunk, primary, secondary, tertiary,
unclassified, residential and living streets are kept (no service roads,
paths or roads Overture could not classify); roads closed to cars and roads
under construction are left out; Overture's one-way rules are kept and its
turn restrictions are not; roads are joined end to end where nothing else
meets them and their shapes simplified to within about four metres; a time
is added to each from its speed limit or its class; and everything else is
dropped.

OpenStreetMap's copyright page: https://www.openstreetmap.org/copyright
Overture's attribution page: https://docs.overturemaps.org/attribution/
