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
| Cardboard001 | karton | https://ambientcg.com/view?id=Cardboard001 |
| Fabric034 | wełna / izolacja | https://ambientcg.com/view?id=Fabric034 |
| Plastic010 | PVC | https://ambientcg.com/view?id=Plastic010 |
| ScatteredLeaves008 | korona drzewa (liście) | https://ambientcg.com/view?id=ScatteredLeaves008 |
| RoofingTiles014A | dachówka | https://ambientcg.com/view?id=RoofingTiles014A |
| Ground099 | węgiel drzewny (kolor złożony z mapy wysokości) | https://ambientcg.com/view?id=Ground099 |

Algorytm powiększania obrazu **AMD FidelityFX Super Resolution 1.0** (EASU i RCAS, licencja MIT, https://github.com/GPUOpen-Effects/FidelityFX-FSR), przepisany na GLSL w `src/render/upscale.ts`.

Dźwięk jest syntezowany w grze (bez plików audio).
