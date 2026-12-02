# Ronda

App de WOD y funcional: planes semanales, lectura de la foto de la rutina, reloj, calendario y peso.

- `web/`: la app que se publica en https://ronda-wod.web.app (Firebase Hosting).
- `functions/`: lectura de rutinas con IA.
- `index.html` en la raíz: versión sin cuenta (GitHub Pages).
- Se publica sola con GitHub Actions en cada cambio a `main` (secretos `FIREBASE_SERVICE_ACCOUNT` y `ANTHROPIC_API_KEY`).
