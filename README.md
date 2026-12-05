# Аналітична платформа для музичного стрімінгового сервісу

Датасет: [Spotify Tracks Dataset (Kaggle)](https://www.kaggle.com/datasets/maharshipandya/-spotify-tracks-dataset), ~114 000 треків.
База даних: MongoDB Atlas (M0), база `spotify`, колекції `tracks_raw` і `tracks`.

## Структура репозиторію

```
.
├── .env
├── .env.example
├── .gitignore
├── requirements.txt
├── scripts/
│   ├── 01_load_data.py
│   └── 02_transform.js
├── queries/
│   ├── part2_queries.js
│   └── part3_indexes.js
├── screenshots/
└── README.md
```

## Налаштування та запуск

Потрібно: Python 3.11+, [mongosh](https://www.mongodb.com/try/download/shell), кластер MongoDB Atlas.

```bash
python3 -m venv venv
source venv/bin/activate
pip install -r requirements.txt

cp .env.example .env      # вписати свій MONGO_URI з Atlas
source .env

# завантажити з Kaggle датасет і покласти файл у корінь репозиторію

# запуск скриптів по черзі
python scripts/01_load_data.py
mongosh "$MONGO_URI" --file scripts/02_transform.js
mongosh "$MONGO_URI" --file queries/part2_queries.js
mongosh "$MONGO_URI" --file queries/part3_indexes.js
```

Формат `.env`:
```
MONGO_URI="mongodb+srv://user:password@cluster0.xxxxx.mongodb.net/"
```

---

## Частина 1 — Завантаження даних та проєктування схеми

**Завантаження:** у `tracks_raw` записано **113 999** документів (з 114 000 рядків CSV один відкинуто, він без `artists` або `track_name`):

![Завантаження](screenshots/01_load.png)

**Трансформація:** у `tracks` — **113 999** документів:

![Трансформація](screenshots/02_transform.png)

### Схема документа в колекції `tracks`

```json
{
  "_id": { "$oid": "6b102a765ca519b6614d5ef0" },
  "track_id": "5SuOikwiRyPMVoIQDJUgSV",
  "album_name": "Comedy",
  "track_name": "Comedy",
  "popularity": 73,
  "duration_ms": 230666,
  "explicit": false,
  "track_genre": "acoustic",
  "artists": ["Gen Hoshino"],
  "audio_features": {
    "danceability": 0.676,
    "energy": 0.461,
    "loudness": -6.746,
    "speechiness": 0.143,
    "acousticness": 0.0322,
    "instrumentalness": 0.00000101,
    "liveness": 0.358,
    "valence": 0.715,
    "tempo": 87.917,
    "key": 1,
    "mode": 0,
    "time_signature": 4
  },
  "duration_sec": 230.7,
  "popularity_tier": "high"
}
```

### Теоретичні питання

**1. Чому аудіохарактеристики винесені в окремий об'єкт `audio_features`? Коли вкладення вигідне, а коли створює проблеми?**

Аудіохарактеристики - це окрема логічна група даних (тех профіль звучання), що відрізняється від метаданих (`track_name`, `artists`, `popularity`).

Вкладення вигідне, коли дані належать лише цьому документу (зв'язок 1:1) і читаються разом з ним; також таку групу зручно залишати/відкидати однією проєкцією: `{ audio_features: 1 }` або `{ audio_features: 0 }` та можна оновити однією операцією.

Вкладення створює проблеми, коли вкладена структура росте (документ наближається до ліміту 16 МБ) або якщо вкладені дані потрібні окремо чи є спільними для багатьох документів (тоді краще окрема колекція). Також запити й індекси від цього стають довшими (наприклад, `"audio_features.danceability"`).

**2. Чому виконавці зберігаються як масив, а не як рядок? Які запити стають простішими?**

Для прикладу, для `"Drake;Future"` знайти треки виконавця можна лише регулярним виразом, що повільно і може бути не точним. У масиві `["Drake", "Future"]` кожен виконавець це окреме значення, з яким MongoDB працює напряму.

Простішими стають:
- точний пошук за виконавцем;
- індекс `{ artists: 1 }` стає multikey-індексом, окремий ключ на кожного виконавця;
- аналітика по виконавцях через `$unwind: "$artists"` + `$group`.

---

## Частина 2 — Запити до даних

Файл: `queries/part2_queries.js`.

> У `tracks` 113 999 документів, але лише **89 740 унікальних `track_id`** — один трек може повторюватися в кількох жанрах.

### Завдання 1. Треки для вечірки

```js
db.tracks.find({
  "audio_features.danceability": { $gt: 0.7 },
  "audio_features.energy":       { $gt: 0.7 },
  duration_ms:                   { $gte: 180000, $lte: 300000 }
})
```

Умови в одному фільтрі об'єднуються через AND. До вкладених полів звертаємося через dot-нотацію, «від 3 до 5 хвилин» — діапазон `$gte`/`$lte`.

**Результат:** 7 311 документів. Найпопулярніший — *Calm Down (with Selena Gomez)* (popularity 92).

### Завдання 2. Виконавці, у яких усі треки популярні

```js
db.tracks.aggregate([
  { $unwind: "$artists" },
  { $group: { _id: { artist: "$artists", track_id: "$track_id" },
              popularity: { $max: "$popularity" } } },
  { $group: { _id: "$_id.artist",
              track_count:    { $sum: 1 },
              min_popularity: { $min: "$popularity" },
              avg_popularity: { $avg: "$popularity" } } },
  { $match: { track_count: { $gte: 3 }, min_popularity: { $gte: 60 } } },
  { $sort: { avg_popularity: -1, track_count: -1, _id: 1 } },
  { $limit: 20 },
  { $project: { _id: 0, artist: "$_id", track_count: 1, min_popularity: 1,
                avg_popularity: { $round: ["$avg_popularity", 1] } } }
])
```

1. `$unwind` трек може мати кілька виконавців (один документ на виконавця)
2. 1й `$group` забираєм дублі: track_id з різними жанрами - рахуємо як 1 трек артиста
3. 2й `$group` агрегуємо - кількість треків, мін і середня популярність по артисту
4. `$match` — ≥ 3 треки і мінімальна популярність ≥ 60 (тобто **всі** треки популярні)
5. Сортування за середньою популярністю, топ-20, округлення до 1 знака

**Результат (топ-20):**

| # | artist | track_count | min_popularity | avg_popularity |
|---|---|---|---|---|
| 1 | Harry Styles | 3 | 89 | 92 |
| 2 | Olivia Rodrigo | 5 | 86 | 87.4 |
| 3 | IVE | 3 | 79 | 84 |
| 4 | Morgan Wallen | 3 | 81 | 83.3 |
| 5 | One Direction | 5 | 80 | 83 |
| 6 | Lil Nas X | 8 | 77 | 82.8 |
| 7 | Måneskin | 5 | 76 | 82.6 |
| 8 | TV Girl | 3 | 80 | 81.7 |
| 9 | Mora | 6 | 69 | 80.3 |
| 10 | Luke Combs | 3 | 79 | 80.3 |
| 11 | Maroon 5 | 3 | 70 | 79.7 |
| 12 | Mitski | 6 | 75 | 78.3 |
| 13 | Mark Ronson | 3 | 74 | 78.3 |
| 14 | LE SSERAFIM | 4 | 75 | 78 |
| 15 | Beach Bunny | 3 | 73 | 78 |
| 16 | Shubh | 5 | 69 | 77.8 |
| 17 | SZA | 4 | 65 | 77.8 |
| 18 | Jhay Cortez | 3 | 75 | 77.7 |
| 19 | Mother Mother | 3 | 76 | 77.3 |
| 20 | Tiago PZK | 4 | 72 | 77 |

### Завдання 3. Нетипові треки

```js
db.tracks.aggregate([
  { $group: { _id: "$track_genre",
              avg_tempo: { $avg: "$audio_features.tempo" },
              std_tempo: { $stdDevPop: "$audio_features.tempo" },
              tracks: { $push: { _id: "$_id", track_name: "$track_name",
                                 popularity: "$popularity", artists: "$artists",
                                 audio_features: { tempo: "$audio_features.tempo" } } } } },
  { $addFields: { outlier_threshold:
      { $add: ["$avg_tempo", { $multiply: [2, "$std_tempo"] }] } } },
  { $unwind: "$tracks" },
  { $match: { $expr: { $gt: ["$tracks.audio_features.tempo", "$outlier_threshold"] } } },
  { $group: { _id: "$_id",
              avg_tempo: { $first: "$avg_tempo" },
              outlier_threshold: { $first: "$outlier_threshold" },
              outlier_tracks: { $push: "$tracks" } } },
  { $project: { _id: 0, avg_tempo: { $round: ["$avg_tempo", 1] }, genre: "$_id",
                outlier_threshold: { $round: ["$outlier_threshold", 1] }, outlier_tracks: 1 } },
  { $sort: { genre: 1 } }
], { allowDiskUse: true })
```

1. `$group` по жанру: середній темп (`$avg`), стандартне відхилення (`$stdDevPop`) і масив треків
2. `$addFields` поріг `mean + 2 · stdDev`
3. `$unwind` + `$match` з `$expr` - треки, темп яких більший за поріг свого жанру
4. 2й `$group` збирає нетипові треки назад у масив по жанру; `$project` формує потрібний вигляд

**Результат:** нетипові треки є у 112 жанрах, загалом 3 506 треків. Для жанру `acoustic` отримано `avg_tempo: 119`, `outlier_threshold: 178.5`, серед треків — *The Legend of Olog-hai, Pt. 1* (tempo 182.379), що збігається з прикладом в умові завдання.

### Завдання 4. Треки для фонової роботи

```js
db.tracks.find({
  "audio_features.loudness":         { $lt: -10 },
  "audio_features.speechiness":      { $lt: 0.1 },
  "audio_features.instrumentalness": { $gt: 0.5 },
  explicit: false
})
```

**Результат:** 9 324 документи. Найпопулярніший — *everything i wanted* (Billie Eilish).

---

## Частина 3 — Індекси та оптимізація

Файл: `queries/part3_indexes.js`.

### Завдання 1. Аналіз запиту та індексація

```js
db.tracks.find({ track_genre: "pop", "audio_features.danceability": { $gte: 0.7 } })
         .sort({ popularity: -1 })
```

Створений індекс:
```js
db.tracks.createIndex({ track_genre: 1, popularity: -1, "audio_features.danceability": 1 })
```

| Показник `explain("executionStats")` | До індексу | Після індексу |
|---|---|---|
| План (`winningPlan`) | `SORT` ← `COLLSCAN` | `FETCH` ← `IXSCAN` |
| `nReturned` | 354 | 354 |
| `totalKeysExamined` | 0 | 412 |
| `totalDocsExamined` | 113 999 | 354 |
| `executionTimeMillis` | 86 | 2 |

![До індексу](screenshots/part3_task1_before.png)
![Після індексу](screenshots/part3_task1_after.png)

**Що змінилося в плані виконання?**
- **До:** `COLLSCAN` MongoDB переглянула всі 113 999 документів, а потім відсортувала результат у пам'яті (стадія `SORT`).
- **Після:** `IXSCAN` → `FETCH` MongoDB читає ключі індексу для жанру `pop`, які вже впорядковані за `popularity`, тому стадії `SORT` більше немає. Документів прочитано рівно стільки, скільки повернуто (354). Час — з 86 до 2 мс.

**Як зрозуміти, що індекс використовується?**
Це видно з виводу `explain("executionStats")`:
- стадія `COLLSCAN` змінилася на `IXSCAN`, а в полі `indexName` вказано назву індексу;
- `totalDocsExamined` зменшився зі 113 999 до 354: було прочитано лише потрібні документи, а не всі;
- `totalKeysExamined` = 412: було переглянуто записи індексу;
- зникла стадія `SORT`.

### Завдання 2. Індекс для пошуку музики для роботи

```js
db.tracks.createIndex({
  explicit: 1,
  "audio_features.instrumentalness": 1,
  "audio_features.speechiness": 1
})

db.tracks.find({
  explicit: false,
  "audio_features.instrumentalness": { $gt: 0.5 },
  "audio_features.speechiness": { $lt: 0.1 }
}).explain("executionStats")
```

`explicit` — умова рівності, тому стоїть першим; далі два діапазонні поля.

Результат `explain("executionStats")` показує, що індекс використовується:
- MongoDB шукала по індексу, а не переглядала всю колекцію (`COLLSCAN`). У полі `indexName` вказано назву саме індексу.
- **Межі пошуку (`indexBounds`) збігаються з умовами запиту:**
  - `explicit: [false, false]` — лише треки без explicit-контенту;
  - `instrumentalness: (0.5, inf.0]` — більше за 0.5;
  - `speechiness: [-inf.0, 0.1)` — менше за 0.1.
- MongoDB прочитала рівно 16 141 документ (`totalDocsExamined`), а не всі 113 999.
