-- Rates checked on 2026-12-09. Amounts are CAD cents.
-- Defaults are quote inputs for the pilot. Benchmarks are posted prices or wage
-- observations and do not represent a booked rate or available inventory.
INSERT INTO rate_catalog (
    id, kind, category, label, region, currency, unit, low_cents, high_cents,
    minimum_minutes, source_name, source_url, observed_on, notes
)
SELECT seed.*
FROM (
    SELECT 'pilot-local-helper' AS id, 'labor_default' AS kind, 'Local helper' AS category, 'Basic errands, sorting and extra hands' AS label, 'Montréal' AS region, 'CAD' AS currency, 'hour' AS unit, 3500 AS low_cents, 3500 AS high_cents,
        60 AS minimum_minutes, 'Taskrabbit Montréal' AS source_name, 'https://www.taskrabbit.ca/locations/montreal/run-errands' AS source_url, '2026-12-09' AS observed_on, 'Proposed customer rate before tax for basic help. The one-hour visit minimum is a pilot assumption.' AS notes
    UNION ALL
    SELECT 'pilot-light-handling', 'labor_default', 'Light handling', 'Carrying boxes or loading', 'Montréal', 'CAD', 'hour', 4000, 4000,
        60, 'Taskrabbit Montréal', 'https://www.taskrabbit.ca/locations/montreal/help-moving', '2026-12-09', 'Proposed customer rate per helper. Vehicle and equipment costs are separate when needed.'
    UNION ALL
    SELECT 'pilot-heavy-handling', 'labor_default', 'Heavy handling', 'Qualified helper for heavy furniture or appliances', 'Montréal', 'CAD', 'hour', 6500, 6500,
        NULL, 'Transport S.P.', 'https://www.kijiji.ca/v-moving-storage/ville-de-montreal/2-heures-et-moins-aide-demenageur-40-h-par-homme-sans-camion/1743792911', '2026-12-09', 'Proposed customer rate per qualified helper. Crew, equipment and travel depend on the actual handling plan.'
    UNION ALL
    SELECT 'pilot-routine-cleaning', 'labor_default', 'Cleaning', 'Routine residential cleaning', 'Montréal', 'CAD', 'hour', 4500, 4500,
        NULL, 'Y CLEAN', 'https://yclean.ca/en/blog/combien-coute-entretien-menager-montreal.html', '2026-12-09', 'Proposed customer rate for routine cleaning with a defined scope.'
    UNION ALL
    SELECT 'pilot-skilled-assembly', 'labor_default', 'Assembly', 'Skilled assembly or maintenance', 'Montréal', 'CAD', 'hour', 6500, 6500,
        NULL, 'Handyman And Designs', 'https://handymananddesigns.com/tarifs', '2026-12-09', 'Proposed customer rate for work requiring an experienced assembler or technician.'
    UNION ALL
    SELECT 'pilot-electrician', 'labor_default', 'Electrical', 'Licensed electrician', 'Montréal', 'CAD', 'hour', 13500, 13500,
        NULL, 'CMEQ', 'https://www.cmeq.org/fileadmin/user_upload/documents/Taux_et_Memoires/Taux_horaires_de_r%C3%A9f%C3%A9rence_-_Grille_-2026-04-V2.pdf#page=1', '2026-12-09', 'Estimate input. Confirm the contractor''s visit minimum, included time, travel and materials.'
    UNION ALL
    SELECT 'pilot-plumber', 'labor_default', 'Plumbing', 'Licensed plumber', 'Montréal', 'CAD', 'hour', 13500, 13500,
        NULL, 'CMMTQ', 'https://www.cmmtq.org/client_file/upload/pdf/Taux/Taux-horaires-tuyauteurs-26-avril-2026.pdf#page=2', '2026-12-09', 'Estimate input. Confirm the actual service-call tariff and included time.'
    UNION ALL
    SELECT 'pilot-hvac', 'labor_default', 'HVAC', 'Refrigeration or heat-pump technician', 'Montréal', 'CAD', 'hour', 14000, 14000,
        NULL, 'CMMTQ', 'https://www.cmmtq.org/client_file/upload/pdf/Taux/Taux-horaires-frigoristes-26-avril-2026.pdf#page=2', '2026-12-09', 'Estimate input. Confirm whether the diagnostic charge includes time or is credited toward a repair.'
) AS seed
WHERE NOT EXISTS (SELECT 1 FROM rate_catalog AS existing WHERE existing.id = seed.id);

INSERT INTO rate_catalog (
    id, kind, category, label, region, currency, unit, low_cents, high_cents,
    minimum_minutes, source_name, source_url, observed_on, notes
)
SELECT seed.*
FROM (
    SELECT 'yoodle-errands' AS id, 'customer_benchmark' AS kind, 'Local helper' AS category, 'Direct-hire errands' AS label, 'Montréal' AS region, 'CAD' AS currency, 'hour' AS unit, 2000 AS low_cents, 2300 AS high_cents,
        NULL AS minimum_minutes, 'Yoodle' AS source_name, 'https://yoodle.ca/helpers/quebec/montreal/errands' AS source_url, '2026-12-09' AS observed_on, 'Typical advertised range for Montréal errands on the marketplace.' AS notes
    UNION ALL
    SELECT 'heysimone-errands', 'customer_benchmark', 'Local helper', 'Errands and light household help', 'Montréal', 'CAD', 'hour', 2500, 3000,
        NULL, 'HeySimone', 'https://www.heysimone.ca/aide-a-domicile/montreal', '2026-12-09', 'Published indicative range for everyday help before applicable fees.'
    UNION ALL
    SELECT 'taskrabbit-errands', 'customer_benchmark', 'Local helper', 'Errands', 'Montréal', 'CAD', 'hour', 3500, 3500,
        60, 'Taskrabbit Montréal', 'https://www.taskrabbit.ca/locations/montreal/run-errands', '2026-12-09', 'Advertised starting price. The selected Tasker may charge more or set a two-hour minimum.'
    UNION ALL
    SELECT 'tellement-mieux-aide-domestique', 'customer_benchmark', 'Local helper', 'Light housekeeping, laundry and local errands', 'Montréal', 'CAD', 'hour', 3500, 3500,
        NULL, 'Tellement Mieux à la Maison', 'https://www.tellementmieuxalamaison.com/service/laide-domestique/', '2026-12-09', 'Regular social-economy home support rate before program subsidies.'
    UNION ALL
    SELECT 'mebm-household-help', 'customer_benchmark', 'Local helper', 'Staffed household support', 'Greater Montréal', 'CAD', 'hour', 4000, 6000,
        NULL, 'Maisons en bonnes mains', 'https://www.maisonsentrebonnesmains.com/soutien-quotidien-maison', '2026-12-09', 'Published staffed-company range varies with the agreed services.'
    UNION ALL
    SELECT 'taskrabbit-moving-help', 'customer_benchmark', 'Light handling', 'Moving help', 'Montréal', 'CAD', 'hour', 4000, 4000,
        60, 'Taskrabbit Montréal', 'https://www.taskrabbit.ca/locations/montreal/help-moving', '2026-12-09', 'Advertised starting price per mover. Check the selected Tasker''s minimum and charges.'
    UNION ALL
    SELECT 'transport-sp-light-handling', 'customer_benchmark', 'Light handling', 'Light and medium carrying without a truck', 'Montréal', 'CAD', 'hour', 4000, 4000,
        120, 'Transport S.P.', 'https://www.kijiji.ca/v-moving-storage/ville-de-montreal/2-heures-et-moins-aide-demenageur-40-h-par-homme-sans-camion/1743792911', '2026-12-09', 'One local provider lists C$40 per helper-hour plus travel.'
    UNION ALL
    SELECT 'transport-sp-heavy-handling', 'customer_benchmark', 'Heavy handling', 'Heavy furniture and appliance carrying without a truck', 'Montréal', 'CAD', 'hour', 6500, 6500,
        120, 'Transport S.P.', 'https://www.kijiji.ca/v-moving-storage/ville-de-montreal/2-heures-et-moins-aide-demenageur-40-h-par-homme-sans-camion/1743792911', '2026-12-09', 'One local provider lists C$65 per helper-hour plus travel. Hiring still depends on crew and equipment needs.'
    UNION ALL
    SELECT 'yclean-standard-cleaning', 'customer_benchmark', 'Cleaning', 'Standard residential cleaning', 'Montréal', 'CAD', 'hour', 3500, 5000,
        NULL, 'Y CLEAN', 'https://yclean.ca/en/blog/combien-coute-entretien-menager-montreal.html', '2026-12-09', 'Local comparison range published by the provider. Its own residential visits use room-based pricing.'
    UNION ALL
    SELECT 'taskrabbit-assembly', 'customer_benchmark', 'Assembly', 'Furniture assembly', 'Montréal', 'CAD', 'hour', 2700, 2700,
        NULL, 'Taskrabbit', 'https://www.taskrabbit.ca/fr-CA/guides-de-couts/assemblage-de-meubles', '2026-12-09', 'Montréal average in the published guide, updated November 1, 2026.'
    UNION ALL
    SELECT 'cmeq-electrician-residential-light', 'customer_benchmark', 'Electrical', 'Light-residential electrical work', 'Québec', 'CAD', 'hour', 12428, 12428,
        NULL, 'CMEQ', 'https://www.cmeq.org/fileadmin/user_upload/documents/Taux_et_Memoires/Taux_horaires_de_r%C3%A9f%C3%A9rence_-_Grille_-2026-04-V2.pdf#page=1', '2026-12-09', 'Association reference effective April 26, 2026. Confirm the contractor''s complete price.'
    UNION ALL
    SELECT 'dnsg-electrical-service-call', 'customer_benchmark', 'Electrical', 'Service call including first hour', 'Montréal South Shore', 'CAD', 'visit', 20000, 20000,
        60, 'DNSG Électrique', 'https://www.dnsgelectrique.ca/appels-de-service', '2026-12-09', 'Published service call includes travel and the first hour. Additional time is priced separately.'
    UNION ALL
    SELECT 'cmmtq-plumber-residential-light', 'customer_benchmark', 'Plumbing', 'Light-residential plumbing work', 'Québec', 'CAD', 'hour', 12370, 12370,
        NULL, 'CMMTQ', 'https://www.cmmtq.org/client_file/upload/pdf/Taux/Taux-horaires-tuyauteurs-26-avril-2026.pdf#page=2', '2026-12-09', 'Association reference effective April 26, 2026. Confirm dispatch, materials and contractor minimum.'
    UNION ALL
    SELECT 'hydrogo-plumbing-service-call', 'customer_benchmark', 'Plumbing', 'Same-day residential service call', 'Montréal', 'CAD', 'visit', 36000, 36000,
        60, 'HydroGo', 'https://hydrogo.ca/fr/prix/', '2026-12-09', 'One provider''s published visit price includes travel and the first hour. Parts cost extra.'
    UNION ALL
    SELECT 'cmmtq-hvac-residential-light', 'customer_benchmark', 'HVAC', 'Light-residential refrigeration work', 'Québec', 'CAD', 'hour', 12351, 12351,
        NULL, 'CMMTQ', 'https://www.cmmtq.org/client_file/upload/pdf/Taux/Taux-horaires-frigoristes-26-avril-2026.pdf#page=2', '2026-12-09', 'Association reference effective April 26, 2026. Contractor diagnostic charges vary.'
    UNION ALL
    SELECT 'airx-hvac-diagnostic', 'customer_benchmark', 'HVAC', 'Diagnostic visit including first hour', 'Montréal', 'CAD', 'visit', 20000, 20000,
        60, 'AirX', 'https://airxmtl.ca/request-service', '2026-12-09', 'Published diagnostic visit before tax. The provider quotes additional work.'
) AS seed
WHERE NOT EXISTS (SELECT 1 FROM rate_catalog AS existing WHERE existing.id = seed.id);

INSERT INTO rate_catalog (
    id, kind, category, label, region, currency, unit, low_cents, high_cents,
    minimum_minutes, source_name, source_url, observed_on, notes
)
SELECT seed.*
FROM (
    SELECT 'jobbank-material-handler' AS id, 'worker_wage' AS kind, 'Light handling' AS category, 'Material handler employee wages' AS label, 'Montréal' AS region, 'CAD' AS currency, 'hour' AS unit, 1660 AS low_cents, 2692 AS high_cents,
        NULL AS minimum_minutes, 'Government of Canada Job Bank' AS source_name, 'https://www.jobbank.gc.ca/wagereport/occupation/16666?wbdisable=false' AS source_url, '2026-12-09' AS observed_on, 'Median employee wage C$21.50/hour. Statistics Canada Labour Force Survey 2024–2025, updated November 18, 2026.' AS notes
    UNION ALL
    SELECT 'indeed-mover-helper-posting', 'worker_wage', 'Light handling', 'Mover or material handler job posting', 'Montréal', 'CAD', 'hour', 1700, 2700,
        NULL, 'Indeed', 'https://emplois.ca.indeed.com/viewjob?jk=c8406241f759dec3', '2026-12-09', 'Advertised employee wage in a single posting. Previous moving experience is optional.'
) AS seed
WHERE NOT EXISTS (SELECT 1 FROM rate_catalog AS existing WHERE existing.id = seed.id);

INSERT INTO rate_catalog (
    id, kind, category, label, region, currency, unit, low_cents, high_cents,
    minimum_minutes, source_name, source_url, observed_on, notes
)
SELECT seed.*
FROM (
    SELECT 'ferrento-four-wheel-dolly-day' AS id, 'rental_benchmark' AS kind, 'Moving equipment' AS category, 'Four-wheel furniture dolly' AS label, 'Montréal · LaSalle' AS region, 'CAD' AS currency, 'day' AS unit, 900 AS low_cents, 900 AS high_cents,
        NULL AS minimum_minutes, 'Location Ferrento' AS source_name, 'https://ferrento.com/fr/categories/material-handling-forklifts' AS source_url, '2026-12-09' AS observed_on, 'Posted base rate. Confirm stock and pickup.' AS notes
    UNION ALL
    SELECT 'ferrento-four-wheel-dolly-week', 'rental_benchmark', 'Moving equipment', 'Four-wheel furniture dolly', 'Montréal · LaSalle', 'CAD', 'week', 2200, 2200,
        NULL, 'Location Ferrento', 'https://ferrento.com/fr/categories/material-handling-forklifts', '2026-12-09', 'Posted weekly rate. Confirm dates and pickup.'
    UNION ALL
    SELECT 'ferrento-moving-hand-truck-day', 'rental_benchmark', 'Moving equipment', 'Moving hand truck', 'Montréal · LaSalle', 'CAD', 'day', 1700, 1700,
        NULL, 'Location Ferrento', 'https://ferrento.com/fr/categories/material-handling-forklifts', '2026-12-09', 'Confirm load capacity and pickup.'
    UNION ALL
    SELECT 'ferrento-moving-hand-truck-week', 'rental_benchmark', 'Moving equipment', 'Moving hand truck', 'Montréal · LaSalle', 'CAD', 'week', 5000, 5000,
        NULL, 'Location Ferrento', 'https://ferrento.com/fr/categories/material-handling-forklifts', '2026-12-09', 'Posted weekly rate. Confirm dates and pickup.'
    UNION ALL
    SELECT 'loutec-appliance-dolly-day', 'rental_benchmark', 'Moving equipment', 'Appliance or moving dolly', 'Québec', 'CAD', 'day', 2300, 2300,
        NULL, 'LOU-TEC', 'https://www.loutec.com/location-outils-equipements/chariot-demenagement/', '2026-12-09', 'Confirm equipment type and branch availability.'
    UNION ALL
    SELECT 'loutec-appliance-dolly-week', 'rental_benchmark', 'Moving equipment', 'Appliance or moving dolly', 'Québec', 'CAD', 'week', 6800, 6800,
        NULL, 'LOU-TEC', 'https://www.loutec.com/location-outils-equipements/chariot-demenagement/', '2026-12-09', 'Confirm equipment type and available dates.'
    UNION ALL
    SELECT 'ferrento-moving-blanket-day', 'rental_benchmark', 'Moving equipment', 'Moving blanket, 6 ft × 6 ft', 'Montréal · LaSalle', 'CAD', 'day', 300, 300,
        NULL, 'Location Ferrento', 'https://ferrento.com/fr/categories/material-handling-forklifts', '2026-12-09', 'Posted rate for the listed blanket.'
    UNION ALL
    SELECT 'loutec-moving-straps-day', 'rental_benchmark', 'Moving equipment', 'Moving straps', 'Québec', 'CAD', 'day', 700, 700,
        NULL, 'LOU-TEC', 'https://www.loutec.com/location-outils-equipements/chariot-demenagement/', '2026-12-09', 'Confirm whether the branch rate applies per strap or per kit.'
    UNION ALL
    SELECT 'ferrento-moving-straps-day', 'rental_benchmark', 'Moving equipment', 'Moving straps', 'Montréal · LaSalle', 'CAD', 'day', 1700, 1700,
        NULL, 'Location Ferrento', 'https://ferrento.com/fr/categories/material-handling-forklifts', '2026-12-09', 'Confirm the kit specifications and stock.'
    UNION ALL
    SELECT 'ferrento-carpet-extractor-day', 'rental_benchmark', 'Cleaning equipment', 'Carpet extractor, 10 gal', 'Montréal · LaSalle', 'CAD', 'day', 4500, 4500,
        NULL, 'Location Ferrento', 'https://ferrento.com/fr/equipment/carpet-cleaner-hd-10-gal', '2026-12-09', 'Posted base rate. Confirm detergent and accessories.'
    UNION ALL
    SELECT 'ferrento-carpet-extractor-weekend', 'rental_benchmark', 'Cleaning equipment', 'Carpet extractor, 10 gal', 'Montréal · LaSalle', 'CAD', 'weekend', 4500, 4500,
        NULL, 'Location Ferrento', 'https://ferrento.com/fr/equipment/carpet-cleaner-hd-10-gal', '2026-12-09', 'Posted weekend offer runs from Friday at noon through Monday at 10 a.m.'
    UNION ALL
    SELECT 'loutec-carpet-extractor-day', 'rental_benchmark', 'Cleaning equipment', 'Carpet extractor, 4–5 gal', 'Québec', 'CAD', 'day', 6000, 6000,
        NULL, 'LOU-TEC', 'https://www.loutec.com/location-equipements/plancher-mur/laveuse-a-tapis-2443506814/', '2026-12-09', 'Posted base rate. Confirm branch stock and supplier fees.'
    UNION ALL
    SELECT 'loutec-carpet-extractor-week', 'rental_benchmark', 'Cleaning equipment', 'Carpet extractor, 4–5 gal', 'Québec', 'CAD', 'week', 21000, 21000,
        NULL, 'LOU-TEC', 'https://www.loutec.com/location-equipements/plancher-mur/laveuse-a-tapis-2443506814/', '2026-12-09', 'Posted weekly base rate. Confirm supplier fees.'
    UNION ALL
    SELECT 'ferrento-pressure-washer-portable-day', 'rental_benchmark', 'Cleaning equipment', 'Portable electric pressure washer, 1,200 PSI', 'Montréal · LaSalle', 'CAD', 'day', 4000, 4000,
        NULL, 'Location Ferrento', 'https://ferrento.com/fr/categories/pressure-washer', '2026-12-09', 'Confirm hoses, accessories and water supply compatibility.'
    UNION ALL
    SELECT 'ferrento-pressure-washer-standard-day', 'rental_benchmark', 'Cleaning equipment', 'Standard 120 V pressure washer', 'Montréal · LaSalle', 'CAD', 'day', 7000, 7000,
        NULL, 'Location Ferrento', 'https://ferrento.com/fr/categories/pressure-washer', '2026-12-09', 'Posted base rate for the separate standard model.'
    UNION ALL
    SELECT 'ferrento-hedge-trimmer-day', 'rental_benchmark', 'Garden equipment', 'Gas hedge trimmer, 60 cm', 'Montréal · LaSalle', 'CAD', 'day', 3500, 3500,
        NULL, 'Location Ferrento', 'https://ferrento.com/fr/categories/landscaping-gardening?page=2', '2026-12-09', 'Confirm fuel, accessories and pickup.'
    UNION ALL
    SELECT 'ferrento-pole-hedge-trimmer-day', 'rental_benchmark', 'Garden equipment', 'Gas pole hedge trimmer', 'Montréal · LaSalle', 'CAD', 'day', 5000, 5000,
        NULL, 'Location Ferrento', 'https://ferrento.com/fr/categories/landscaping-gardening?page=2', '2026-12-09', 'Confirm fuel, reach and pickup.'
    UNION ALL
    SELECT 'ferrento-combination-ladder-day', 'rental_benchmark', 'Access equipment', 'Combination ladder, 20 ft', 'Montréal · LaSalle', 'CAD', 'day', 2500, 2500,
        NULL, 'Location Ferrento', 'https://ferrento.com/fr/categories', '2026-12-09', 'Confirm required working height and actual model.'
    UNION ALL
    SELECT 'loutec-right-angle-drill-day', 'rental_benchmark', 'Power tools', 'Right-angle drill, 3/8 in.', 'Québec', 'CAD', 'day', 2000, 2000,
        NULL, 'LOU-TEC', 'https://www.loutec.com/location-equipements/outillage-divers/?page=3', '2026-12-09', 'Confirm the selected size, bits and branch stock.'
    UNION ALL
    SELECT 'uhaul-local-moving-truck-day', 'rental_benchmark', 'Vehicles', 'Local moving truck', 'Canada', 'CAD', 'day', 1995, 1995,
        NULL, 'U-Haul', 'https://fr.uhaul.com/FrequentlyAskedQuestions/Truck-Rentals/', '2026-12-09', 'Advertised base starts at this price. Mileage and fuel are extra. Confirm a Montréal pickup quote.'
) AS seed
WHERE NOT EXISTS (SELECT 1 FROM rate_catalog AS existing WHERE existing.id = seed.id);
