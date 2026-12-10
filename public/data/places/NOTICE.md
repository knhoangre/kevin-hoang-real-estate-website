# Places data

The files in `dining/` list restaurants and cafés in and around Massachusetts:
a name, a kind (`r` restaurant, `f` fast food, `c` café) and a position. They
are taken from the **Overture Maps Foundation**'s places data
(overturemaps.org), release named in `dining/index.json`, and are used on
kevinhoang.co to count and show the restaurants near homes.

Changes made here: only restaurants, fast-food restaurants, cafés and coffee
shops are kept; records Overture scores below 0.5, records marked closed, and
records supported only by a business registry are left out; trailing "Inc",
"LLC", "Corp" and "Ltd" are taken off names; the same name within about 40
metres is kept once; and everything but the name, the kind and the position is
dropped.

Overture's places data comes from several sources, each under its own licence:

- **Meta, Microsoft, Uberall, DAC, RenderSEO, BrightQuery and others**:
  Community Data License Agreement – Permissive, Version 2.0,
  https://cdla.dev/permissive-2-0/
- **Foursquare**: Copyright 2024 Foursquare Labs, Inc. All rights reserved.
  Licensed under the Apache License, Version 2.0,
  https://www.apache.org/licenses/LICENSE-2.0. Foursquare data was transformed
  to the Overture schema by Overture, and reduced further here as described
  above. Foursquare's NOTICE: https://opensource.foursquare.com/places-notice-txt/
- **AllThePlaces**: CC0 1.0, https://creativecommons.org/publicdomain/zero/1.0/

Overture's attribution page: https://docs.overturemaps.org/attribution/
