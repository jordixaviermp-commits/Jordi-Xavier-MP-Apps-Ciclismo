# Jordi-Xavier-MP-Apps-Ciclismo
Apps de ciclismo.

## Pacing (`pacing/`)
App web instalable para repartir el esfuerzo en una marcha: subes un track (.gpx o .fit), indicas tu FTP y tu peso, eliges el objetivo (*Terminarla*, *Buen tiempo*, *A tope*) y obtienes:

- vatios recomendados por tramo (puertos, llano, rompepiernas y descensos), con IF, duración y velocidad estimada;
- perfil de altimetría interactivo y mapa, enlazados (desliza el dedo y ves vatios, pendiente y velocidad en ese punto);
- **pantalla de avituallamiento** para marchas largas: catálogo de alimentos configurable (gramos de hidratos, sodio, cafeína y líquido por unidad; puedes crear los tuyos), plan automático que **varía** (no repite el mismo gel: alterna dulce y salado, comida sólida al principio y en los avituallamientos, geles en las subidas, cafeína solo en la segunda mitad, sales si falta sodio), tomas y puntos de avituallamiento sobre el perfil, botón «Lo que toca» en cualquier kilómetro, edición a mano de cada toma, hidratos por hora frente al objetivo y avisos;
- texto de estrategia generado a partir de los datos de la ruta.

Publicada en GitHub Pages con `.github/workflows/pages.yml` (Settings → Pages → Source: GitHub Actions): https://jordixaviermp-commits.github.io/Jordi-Xavier-MP-Apps-Ciclismo/

Todo se calcula en el navegador y se guarda en el dispositivo. Solo sale a la red la previsión de Open-Meteo (si pones fecha) y los mosaicos del mapa de OpenStreetMap.

| Parte | Qué es |
|---|---|
| `pacing/js/track.js` | Lectura de GPX/FIT, suavizado de altitud, subidas y modelo físico (potencia ↔ velocidad) |
| `pacing/js/pacing.js` | Tramos, reparto de potencia por IF objetivo, frescura y texto |
| `pacing/js/fuel.js` | Catálogo de alimentos, generador de tomas con variedad, «lo que toca», resumen y avisos |
| `pacing/js/fuelui.js` | Pantalla de avituallamiento (tomas, alimentos, puntos y diálogos) |
| `pacing/js/app.js` | Interfaz (inicio, ruta, mapa) |
| `scripts/gran-fondo-ejemplo.mjs` | Genera la ruta de ejemplo (sintética, ~200 km con tres puertos) |

**Límites conocidos:** los valores del catálogo son típicos (un gel de 25 g, un bidón de 30 g…): revísalos con tus envases; ni el plan de ritmos ni el de comida son consejo médico o de un nutricionista; los vatios salen de un modelo físico propio (masa, CdA, rodadura) y de reglas de reparto, no de datos medidos; el TSS y la frescura son estimaciones. CTL y ATL se introducen a mano: aún no hay conexión con Strava.

## Probar
```bash
node --test tests/*.test.mjs        # reglas del motor
cd pacing && python3 -m http.server 8000   # http://localhost:8000
```
