# Greek row research summary (UCLA fraternity/sorority houses)

Per-house notes: `data/arch/<slug>/refs/notes.json` (32 houses). Cached API responses: `cache/` (index in `cache/index.tsv`); yearbook page renders in `cache/yearbook/`.

Main finding: Wikimedia Commons has **no** standalone photos of these houses. The useful sources were the UCLA *Southern Campus* yearbooks on Commons (public-domain PDFs, `File:Southern campus (IA southerncampusYYYYuniv).pdf`). Their per-page text layer (from `prop=imageinfo&iiprop=metadata`) gave addresses and descriptions, and a few pages have house photos. Page numbers below are PDF pages, not printed page numbers. Wikimedia sent many HTTP 429 responses, so several planned searches were not run (listed at the end).

## Per house (one line each)
- sigma_chi: 1 photo, high confidence (1960 p409, new house opened 1959, mid-century modern, 2 flat-roofed storeys on a hillside, ribbon windows, diagonal concrete stair). Address 459 (street not tagged).
- alpha_tau_omega: no photo. Address conflict: Wikidata Q123456224 says 613 Gayley, which OSM gives to Phi Kappa Psi. ATO moved off "upper Strathmore" by 1960.
- theta_delta_chi: no photo. 547 Gayley, "large Spanish-style house", pool and patio with palms (1950 p389).
- phi_delta_theta: no photo. In 1938 the chapter was on Rochester Ave.
- beta_theta_pi: 1 photo, medium confidence (1938 p366, upper balcony: white stucco, wrought-iron scroll railing, timber corbels, dark shutters). 581 Gayley; PCAD 1267.
- sigma_phi_epsilon: nothing found.
- sigma_nu: no photo. 601 Gayley, English Tudor house started Feb 1940, called "The Castle" in 1960.
- alpha_gamma_omega: no photo. Called the "monastery on the hill".
- triangle: no photo. 519 Landfair, engineering fraternity house.
- lambda_chi_alpha: 1 architect's rendering, high confidence (1950 p355, modernist flat roof, ribbon windows, sunshade bands, ΛΧΑ on the wall by the door). 10918 Strathmore.
- zeta_beta_tau: no photo of this house. 10924 Strathmore, "colonial structure", "Strathmore White House". The name is ΖΒΤ, so OSM's "Theta" is wrong.
- phi_kappa_psi: no photo of the 2013 building. 613 Gayley (same conflict as ATO).
- theta_xi: 1 photo, low confidence (1938 p388 patio: stucco wall, French doors). 629 Gayley, built around a large oak, overlooks campus.
- phi_kappa_sigma: 1 photo, medium confidence (1938 p380 front door: white stucco, panelled wood door, vines). 10938 Strathmore. Architects from Wikidata: Webber, Staunton & Spaulding.
- sigma_pi: no photo. 612 Landfair, "southern mansion".
- delta_sigma_phi: no photo. 620 Landfair, "big white abode".
- delta_tau_delta: no photo. Left its Gayley house in 1938 and built a new one (OSM says 1939).
- sigma_alpha_epsilon: no photo. New house on Gayley, fall 1940.
- theta_chi: no photo. Heated backyard pool (1960).
- alpha_epsilon_pi: 1 photo, low confidence (Phi Sigma Delta's house at 645 Landfair, 1950 p367). Match rests on OSM housenumber 645, the 1941 build date, and the national merger of the two fraternities. The 1960 yearbook puts AEPi at 565 Gayley.
- pi_kappa_phi: nothing (building is from 1990).
- gamma_phi_beta, alpha_gamma_delta, alpha_chi_omega, delta_gamma, alpha_phi, kappa_kappa_gamma: no photos, no new addresses.
- pi_beta_phi: 1 photo, low confidence (1938 p416, doorway only). 700 Hilgard.
- chi_omega: no photo. 708 Hilgard (medium confidence, read from the OCR text).
- kappa_alpha_theta: no photo. 736 Hilgard. Architect of record Pierpont Davis (UCLA Magazine).
- kappa_delta: no photo. 800 (OSM).
- alpha_delta_pi: no photo. New wing in 1950 made it the row's largest; "hilltop house".
- Row-level: `data/raw/arch/greek_row/southern_campus_1938_p392_hilgard_aerial.jpg` is a 1938 aerial from the Goodyear Blimp over the Hilgard sorority row. It shows hipped and gabled roofs and courtyard houses along the street. Individual houses are not identified.

## Chapters and addresses not in the OSM list
| Chapter | Address / location | Source |
|---|---|---|
| Phi Sigma Delta | 645 Landfair (corner lot) | Southern Campus 1950 p367 |
| Kappa Sigma | "spacious chapter house on Strathmore"; owns "upper Strathmore" (1960); 1938 photo of entrance with ΚΣ | SC 1950 p352, 1960 p389, 1938 p374 |
| Sigma Alpha Mu | new chapter house on Gayley, finished in 1950 (rendering on the page) | SC 1950 p373 |
| Zeta Psi | house on Hilgard | SC 1950 p395, 1960 p425 |
| Alpha Omicron Pi | 894 Hilgard | SC 1960 p324 |
| Phi Mu | 646 Hilgard | SC 1960 p349 |
| Phi Sigma Sigma | 972 Hilgard, "very bottom of sorority row" | SC 1960 p350-351 |
| Acacia | "916 Hilgard" (garbled OCR; low confidence) | SC 1960 p372 |
| Delta Upsilon | planning a new house on Gayley (1940) | SC 1940 p430 |
| Delta Kappa Epsilon | site on Granville (1950) | SC 1950 p342 |
| (dorm) Winslow Arms | 943 Hilgard | SC 1960 p444 |

## Source URLs
- Yearbooks: https://commons.wikimedia.org/wiki/File:Southern_campus_(IA_southerncampus1938univ).pdf (also 1940, 1950, 1956, 1960; text layers read for 1931 and 1952 too). Licence: Public domain (Commons extmetadata).
- Wikidata: Q123456211, Q123457167, Q123456224 (no images, style or heritage statements; PCAD/archINFORM ids only).
- https://newsroom.ucla.edu/magazine/walking-westwood-national-register-historic-places (Kappa Alpha Theta architect)
- https://newsroom.ucla.edu/magazine/sigma-nu-fraternity-it-services (Sigma Nu chapter 1930)
- No LA Historic-Cultural Monument designation was found for any house. This was not checked against the HCM list itself, which is on a host this session cannot reach.

## Searches run
Commons file search (srnamespace=6): UCLA fraternity; UCLA sorority; Gayley Avenue; Hilgard Avenue; Strathmore Drive Westwood; Landfair Avenue; Westwood fraternity; sorority row UCLA; fraternity row UCLA; Greek row UCLA; fraternity house Westwood Los Angeles. All hits were yearbook PDFs or unrelated files (St. Alban's church, Westwood Village, Strathmore/Sheats apartments).
Commons category: Category:Fraternity and sorority houses in California (empty).
enwiki search: "Gayley Avenue" fraternity (0 hits); "Hilgard Avenue" sorority (4 hits, nothing house-specific); UCLA fraternity row Westwood chapter house; "Landfair Avenue" (Landfair Apartments only).
newsroom.ucla.edu search: fraternity house; sorority house; Greek row; Gayley Avenue fraternity; Hilgard Avenue sorority; Strathmore; Landfair; chapter house; fraternity row.
Not run because of repeated HTTP 429 responses: Commons "sorority house Los Angeles"; Category:Westwood, Los Angeles; Category:Hilgard Avenue; Category:Gayley Avenue; Commons filetype:bitmap searches; enwiki "Strathmore Drive" Los Angeles; Southern Campus 1947. UCLA Library digital collections were not searched.
