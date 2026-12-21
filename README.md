# Ballistic FPS

Przeglądarkowy FPS, którego wyróżnikiem jest zaawansowana balistyka i destrukcja otoczenia.
Pociski są symulowane fizycznie (nie hitscan) i niszczą lub penetrują świat zależnie od
materiału, broni i amunicji.

## Status
Rdzeń balistyki z testami + prototyp M3 (pole gęstości, Surface Nets, wygryzanie kraterów) w scenie "range lab".

## Komendy
- `npm test` – testy jednostkowe rdzenia (Vitest)
- `npm run typecheck` – sprawdzenie typów
- `npm run dev` – prototyp w przeglądarce (http://localhost:5173): LPM strzał, 1–8 amunicja (8 = RPG-7), R reset, G tor
- `npm run bench` – koszt świata: pamięć, meshowanie, czas strzału i przebudowy
- `npm run lab` – tabela maks. penetracji amunicja × materiał (do kalibracji danych)

## Dokumenty
- [docs/CONCEPT.md](docs/CONCEPT.md) – wizja, zakres MVP, stack
- [docs/BALLISTICS.md](docs/BALLISTICS.md) – model balistyki i penetracji
- [docs/MATERIALS.md](docs/MATERIALS.md) – materiały i destrukcja
- [TASKS.md](TASKS.md) – lista zadań wg kamieni milowych
