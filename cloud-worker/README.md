# Vital Cloud Worker

Guarda las fotos de Vital en el bucket R2 `vital`. Un solo usuario y un solo
token. Escribe con el binding de R2, así que **no usa llaves S3**: el único
secret es `API_TOKEN`. Patrón tomado de `velody/cloud-worker` (`src/auth.ts` es
copia literal).

## API

| Método | Ruta | |
|---|---|---|
| GET | `/health` | sin token |
| PUT | `/fotos/:nombre` | cuerpo = jpeg, `Authorization: Bearer <API_TOKEN>` |
| GET | `/fotos/:nombre` | |
| DELETE | `/fotos/:nombre` | |
| POST | `/revision` | resumen de la semana (conteos, sensaciones y registros con nota) → `{analisis, sugerencias, secciones}` vía Groq |

`:nombre` tiene que ser como los que genera la app (`abc123.jpg`); cualquier otra cosa → 404.

## Setup (una vez, desde esta carpeta)

```bash
pnpm install
pnpm exec wrangler login
pnpm exec wrangler secret put API_TOKEN      # pega tu token (no se ve al pegar)
pnpm exec wrangler secret put GROQ_API_KEY   # llave de Groq para la revisión semanal (opcional)
pnpm run deploy                            # anota la URL https://vital-cloud.<subdominio>.workers.dev
curl https://vital-cloud.<subdominio>.workers.dev/health   # → {"ok":true}
```

En la app: Ajustes → Nube e IA → URL del Worker + el mismo token.

Modelo de Groq: `openai/gpt-oss-120b` (como Veya); para cambiarlo, agrega `GROQ_MODEL` en `[vars]`.
Si Groq falla, `/revision` responde 502 y la app arma la revisión con reglas locales.

Antes de mandar la semana a Groq, el Worker calcula los números por actividad (días, tiempo,
sensaciones, metas con su número y la racha aparte) en `src/hechos.ts`. Al volver, revisa que
el texto cuadre con esos datos: números, metas "X días contra la meta de Y", sensaciones ligadas
a la actividad correcta, cierre sobre la primera sugerencia y citas que estén en las notas. Si
algo no cuadra, pide una corrección al mismo modelo; si sigue sin cuadrar, reescribe solo esa
sección con datos seguros. En los logs solo queda qué sección falló, nunca el texto.

Además le da al modelo los registros que más vale la pena destacar (lo más largo, días enteros,
lo que terminó o empezó), la comparación de cada actividad con la semana anterior (sus diferencias
también se revisan) y lo que sigue abierto de semanas pasadas: notas de las 6 semanas anteriores,
leídas de `respaldos/ultimo.json` en el bucket, que comparten palabras con las de esta semana. Si no
hay respaldo, la revisión sale igual, sin seguimiento. La comparación va como primera fila de
"destacado" y el seguimiento como última, así la app actual las muestra sin cambios.

## Tests

```bash
pnpm test        # handler contra un bucket falso en memoria
pnpm typecheck
```
