// Частина 2 - Запити до даних
// queries/part2_queries.js

db = db.getSiblingDB("spotify");

// функція для додавання заголовку, кількості й перші N-результатів
function show(title, docs, n) {
  n = n || 5;
  print("\n==================================================");
  print(title);
  print("Знайдено: " + docs.length + " (показано перші " + Math.min(n, docs.length) + ")");
  print("==================================================");
  docs.slice(0, n).forEach(d => printjson(d));
}

// оскільки у датасеті один і той самий трек (track_id) може повторюватися - перевіряємо на унікальність
const totalDocs = db.tracks.countDocuments();
const uniqueTracks = db.tracks.aggregate([
  { $group: { _id: "$track_id" } },
  { $count: "n" }
]).toArray()[0].n;
print("Документів у tracks: " + totalDocs + ", унікальних track_id: " + uniqueTracks);


// Завдання 1. Треки для вечірки
// danceability > 0.7, energy > 0.7, тривалість 3–5 хв (180000–300000 мс)
const partyTracks = db.tracks.find(
  {
    "audio_features.danceability": { $gt: 0.7 },
    "audio_features.energy":       { $gt: 0.7 },
    duration_ms:                   { $gte: 180000, $lte: 300000 }
  },
  {
    _id: 0,
    track_name: 1,
    artists: 1,
    track_genre: 1,
    popularity: 1,
    duration_sec: 1,
    "audio_features.danceability": 1,
    "audio_features.energy": 1
  }
).sort({ popularity: -1 }).toArray();

show("Завдання 1. Треки для вечірки", partyTracks);


// Завдання 2. Виконавці, у яких усі треки популярні
// ≥ 3 треки і мінімальна популярність ≥ 60%, топ-20 артистів
const popularArtists = db.tracks.aggregate([
  // трек може мати кілька виконавців (один док на виконавця)
  { $unwind: "$artists" },

  // забираєм дублі: track_id з різними жанрами - рахуємо як 1 трек артиста
  {
    $group: {
      _id: { artist: "$artists", track_id: "$track_id" },
      popularity: { $max: "$popularity" }
    }
  },

  // агрегуємо
  {
    $group: {
      _id: "$_id.artist",
      track_count:    { $sum: 1 },
      min_popularity: { $min: "$popularity" },
      avg_popularity: { $avg: "$popularity" }
    }
  },

  // умова популярності
  { $match: { track_count: { $gte: 3 }, min_popularity: { $gte: 60 } } },

  // топ-20
  { $sort: { avg_popularity: -1, track_count: -1, _id: 1 } },
  { $limit: 20 },

  {
    $project: {
      _id: 0,
      artist: "$_id",
      track_count: 1,
      min_popularity: 1,
      avg_popularity: { $round: ["$avg_popularity", 1] }
    }
  }
]).toArray();

show("Завдання 2. Топ-20 артистів, у яких усі треки популярні", popularArtists, 20);


// Завдання 3. Нетипові треки
// tempo > mean жанру + 2 * stdDev жанру
const tempoOutliers = db.tracks.aggregate([
  // stats по жанру
  {
    $group: {
      _id: "$track_genre",
      avg_tempo: { $avg: "$audio_features.tempo" },
      std_tempo: { $stdDevPop: "$audio_features.tempo" },
      tracks: {
        $push: {
          _id: "$_id",
          track_name: "$track_name",
          popularity: "$popularity",
          artists: "$artists",
          audio_features: { tempo: "$audio_features.tempo" }
        }
      }
    }
  },

  // умова
  {
    $addFields: {
      outlier_threshold: { $add: ["$avg_tempo", { $multiply: [2, "$std_tempo"] }] }
    }
  },

  { $unwind: "$tracks" },
  { $match: { $expr: { $gt: ["$tracks.audio_features.tempo", "$outlier_threshold"] } } },

  {
    $group: {
      _id: "$_id",
      avg_tempo:         { $first: "$avg_tempo" },
      outlier_threshold: { $first: "$outlier_threshold" },
      outlier_tracks:    { $push: "$tracks" }
    }
  },

  {
    $project: {
      _id: 0,
      avg_tempo:         { $round: ["$avg_tempo", 1] },
      genre:             "$_id",
      outlier_threshold: { $round: ["$outlier_threshold", 1] },
      outlier_tracks:    1
    }
  },
  { $sort: { genre: 1 } }
], { allowDiskUse: true }).toArray();

show("Завдання 3. Нетипові треки за темпом (по жанрах)", tempoOutliers, 2);
print("Кількість нетипових треків у всіх жанрах: " +
      tempoOutliers.reduce((s, g) => s + g.outlier_tracks.length, 0));


// Завдання 4: Треки для фонової роботи
// loudness < -10, speechiness < 0.1, instrumentalness > 0.5, explicit = false
const workTracks = db.tracks.find(
  {
    "audio_features.loudness":         { $lt: -10 },
    "audio_features.speechiness":      { $lt: 0.1 },
    "audio_features.instrumentalness": { $gt: 0.5 },
    explicit: false
  },
  {
    _id: 0,
    track_name: 1,
    artists: 1,
    track_genre: 1,
    popularity: 1,
    "audio_features.loudness": 1,
    "audio_features.speechiness": 1,
    "audio_features.instrumentalness": 1,
    explicit: 1
  }
).sort({ popularity: -1 }).toArray();

show("Завдання 4. Треки для фонової роботи", workTracks);
