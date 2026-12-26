# Autorzy zasobów

Modele broni w kadrze (Sketchfab, licencja [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)), autor **TastyTony**. Modele zostały przeskalowane do rzeczywistej długości broni; materiały w formacie spec-gloss przepisano przy wczytaniu na metal/roughness (`src/render/viewmodel.ts`). Ta sama lista jest w grze: menu → Autorzy (`data/credits.json`).

| Model | Użycie w grze | Źródło |
|---|---|---|
| Low-Poly Beretta 92fs | pistolet 9 mm | https://sketchfab.com/3d-models/859943889553467eaa0203400117c595 |
| Low-Poly M4a1 | karabin 5.56 | https://sketchfab.com/3d-models/8cab1cbeb82c4396a154f9fc8771417b |
| Low-Poly FN SCAR H | karabin 7.62 | https://sketchfab.com/3d-models/c52bc2a8ddaa47caa34e94d69ff72d96 |
| Low-Poly Remington 870 | strzelba 12ga | https://sketchfab.com/3d-models/8766498ce778479aa03c3b6078937510 |
| Low-Poly RPG-7 | RPG-7 | https://sketchfab.com/3d-models/5243ac034391491f9a47f797ea212afe |

Faktury materiałów (ambientCG, licencja [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/), podpis nie jest wymagany): mapy koloru, normalnych, chropowatości i wysokości przeskalowane do 512 px w `public/textures/`; przypisanie do materiałów w `data/textures.json`.

| Tekstura | Użycie w grze | Źródło |
|---|---|---|
| Concrete034 | beton, zaprawa, cegła, szamot | https://ambientcg.com/view?id=Concrete034 |
| Plaster001 | tynk, płyta g-k | https://ambientcg.com/view?id=Plaster001 |
| Wood099 | drewno, sklejka | https://ambientcg.com/view?id=Wood099 |
| Metal049A | stal, blacha | https://ambientcg.com/view?id=Metal049A |
| Ground109 | grunt | https://ambientcg.com/view?id=Ground109 |
| Ground080 | piasek | https://ambientcg.com/view?id=Ground080 |
| Asphalt031 | asfalt | https://ambientcg.com/view?id=Asphalt031 |
| Fabric086 | tkanina (worki) | https://ambientcg.com/view?id=Fabric086 |
| Fabric034 | wełna / izolacja | https://ambientcg.com/view?id=Fabric034 |
| Plastic010 | PVC | https://ambientcg.com/view?id=Plastic010 |
| ScatteredLeaves008 | korona drzewa (liście) | https://ambientcg.com/view?id=ScatteredLeaves008 |
| RoofingTiles014A | dachówka | https://ambientcg.com/view?id=RoofingTiles014A |
| Ground099 | węgiel drzewny (kolor złożony z mapy wysokości) | https://ambientcg.com/view?id=Ground099 |

Algorytm powiększania obrazu **AMD FidelityFX Super Resolution 1.0** (EASU i RCAS, licencja MIT, https://github.com/GPUOpen-Effects/FidelityFX-FSR), przepisany na GLSL w `src/render/upscale.ts`.

Wygładzanie krawędzi: **SMAA** (Jorge Jimenez i in., https://github.com/iryoku/smaa) i **FXAA** (NVIDIA, wersja Jaspera Flicka i Dave'a Hoskinsa) w portach z three.js (MIT, https://github.com/mrdoob/three.js), ze zmianami w `src/render/antialias.ts`.

Postaci zombie, ruch i nagrania dźwięków (przerobione skryptami `tools/zombie/`, `tools/hands/`, `tools/build_sounds.py` i `tools/build_fx_sounds.py`):

| Zasób | Autor | Licencja | Użycie w grze | Źródło |
|---|---|---|---|---|
| MakeHuman: siatka bazowa, szkielet, skóry i ubrania | MakeHuman Community | CC0 1.0 | postaci zombie (modele złożone i przerobione w tools/zombie) | https://github.com/makehumancommunity/makehuman |
| 100STYLE | Ian Mason, Sebastian Starke, Taku Komura | CC BY 4.0 | chód zombie (ruch przeniesiony na szkielet gry, zapętlony, zmieniony) | https://zenodo.org/records/8127870 |
| CMU Graphics Lab Motion Capture Database | Carnegie Mellon University (NSF EIA-0196217) | użycie dowolne | bieg, pełzanie i wstawanie zombie | http://mocap.cs.cmu.edu |
| The Free Firearm Sound Library | Ben Jaszczak, Brian Nelson, Kevin Heras, Matthew Nanney | CC0 1.0 | wystrzały 9 mm, 5.56, 7.62 i 12ga | https://opengameart.org/content/the-free-firearm-sound-library |
| Gun Reload Sounds | SpringySpringo | CC0 1.0 | przeładowanie | https://opengameart.org/content/gun-reload-sounds |
| Gun Reload Sound Effects | BMacZero | CC0 1.0 | przeładowanie | https://opengameart.org/content/gun-reload-sound-effects |
| Handgun Reload Sound Effect | zer0_sol | CC0 1.0 | przeładowanie pistoletu | https://opengameart.org/content/handgun-reload-sound-effect |
| Shotgun Reload Sound Effects | zer0_sol | CC0 1.0 | przeładowanie strzelby | https://opengameart.org/content/shotgun-reload-sound-effects |
| Zombies Sound Pack | artisticdude | CC0 1.0 | głosy zombie | https://opengameart.org/content/zombies-sound-pack |
| 80 CC0 Creature SFX | rubberduck | CC0 1.0 | głosy zombie, trafienia w ciało | https://opengameart.org/content/80-cc0-creature-sfx |
| MakeHuman: dłoń i przedramię | MakeHuman Community | CC0 1.0 | ręce trzymające broń (rękaw i chwyty z tools/hands) | https://github.com/makehumancommunity/makehuman |
| 100 CC0 SFX | rubberduck | CC0 1.0 | trafienia w materiały, upadki brył, wybuchy i RPG | https://opengameart.org/content/100-cc0-sfx |
| 100 CC0 SFX #2 | rubberduck | CC0 1.0 | trafienia w materiały, upadki brył, wybuchy i RPG | https://opengameart.org/content/100-cc0-sfx-2 |
| 100 CC0 metal and wood SFX | rubberduck | CC0 1.0 | trafienia w materiały, upadki brył, wybuchy i RPG | https://opengameart.org/content/100-cc0-metal-and-wood-sfx |
| 25 CC0 bang / firework SFX | rubberduck | CC0 1.0 | trafienia w materiały, upadki brył, wybuchy i RPG | https://opengameart.org/content/25-cc0-bang-firework-sfx |
| 35 wooden cracks/hits/destructions | Independent.nu | CC0 1.0 | trafienia w materiały, upadki brył, wybuchy i RPG | https://opengameart.org/content/35-wooden-crackshitsdestructions |

CMU: „The data used in this project was obtained from mocap.cs.cmu.edu. The database was created with funding from NSF EIA-0196217.” Konwersja do BVH: B. Hahne.

Pozostałe dźwięki (rykoszety, łuski, kroki) są syntezowane w grze.

Obiekty z modeli 3D zamienionych na bryły z materiałów gry (`tools/voxmodel.ts`; kształt uproszczony, bez tekstur i logo):

| Model | Autor i licencja | Użycie w grze | Źródło |
|---|---|---|---|
| Car Concept | Eric Chadwick / Darmstadt Graphics Group GmbH (na podstawie modelu Unity Fan, CC0), CC BY 4.0 | samochód sportowy | https://github.com/KhronosGroup/glTF-Sample-Assets/tree/main/Models/CarConcept |
| Concrete Road Barrier 02 | Poly Haven, CC0 1.0 | bariera betonowa | https://polyhaven.com/a/concrete_road_barrier_02 |
| Wooden Table 03 | Poly Haven, CC0 1.0 | szafka drewniana | https://polyhaven.com/a/WoodenTable_03 |
| Barrel_01 | Jorge Camacho (Poly Haven), CC0 1.0 | beczka stalowa | https://polyhaven.com/a/Barrel_01 |
| wine_barrel_01 | James Ray Cock (Poly Haven), CC0 1.0 | beczka na wino | https://polyhaven.com/a/wine_barrel_01 |
| wooden_crate_02 | James Ray Cock, Jurita Burger (Poly Haven), CC0 1.0 | skrzynia drewniana | https://polyhaven.com/a/wooden_crate_02 |
| wooden_military_crate | Prabhjinder Singh (Poly Haven), CC0 1.0 | skrzynia wojskowa | https://polyhaven.com/a/wooden_military_crate |
| steel_frame_shelves_01 | James Ray Cock (Poly Haven), CC0 1.0 | regał stalowy | https://polyhaven.com/a/steel_frame_shelves_01 |
| worn_metal_rack | Luca B (Poly Haven), CC0 1.0 | regał zużyty | https://polyhaven.com/a/worn_metal_rack |
| wooden_picnic_table | Ulan Cabanilla (Poly Haven), CC0 1.0 | stół piknikowy | https://polyhaven.com/a/wooden_picnic_table |
| propane_tank | Slinc (Poly Haven), CC0 1.0 | butla z gazem | https://polyhaven.com/a/propane_tank |
| portable_generator | James Ray Cock (Poly Haven), CC0 1.0 | agregat | https://polyhaven.com/a/portable_generator |
| gothic_statue | Benny Weimer (Poly Haven), CC0 1.0 | figura gotycka | https://polyhaven.com/a/gothic_statue |
| large_castle_door | Tina (Poly Haven), CC0 1.0 | drzwi zamkowe | https://polyhaven.com/a/large_castle_door |
| large_iron_gate | Josh Dean (Poly Haven), CC0 1.0 | brama żelazna | https://polyhaven.com/a/large_iron_gate |
| metal_trash_can | GurJas Studios (Poly Haven), CC0 1.0 | kosz na śmieci | https://polyhaven.com/a/metal_trash_can |
| utility_box_02 | James Ray Cock (Poly Haven), CC0 1.0 | skrzynka uliczna | https://polyhaven.com/a/utility_box_02 |
| fire_hydrant | Gonçalo Felício (Poly Haven), CC0 1.0 | hydrant | https://polyhaven.com/a/fire_hydrant |
| painted_wooden_bench | Kirill Sannikov (Poly Haven), CC0 1.0 | ławka | https://polyhaven.com/a/painted_wooden_bench |
| sofa_02 | Kirill Sannikov (Poly Haven), CC0 1.0 | sofa | https://polyhaven.com/a/sofa_02 |
| WoodenTable_01 | Ethan Place (Poly Haven), CC0 1.0 | stół niski | https://polyhaven.com/a/WoodenTable_01 |
| painted_wooden_chair_01 | Kuutti Siitonen (Poly Haven), CC0 1.0 | krzesło | https://polyhaven.com/a/painted_wooden_chair_01 |
| Numeryczny model terenu i pokrycia terenu | Główny Urząd Geodezji i Kartografii (Geoportal), dane publiczne bez opłat i ograniczeń | rzeźba, rzeka i las mapy „Dolina” | https://www.geoportal.gov.pl |
