// Частина 3 — Індекси та оптимізація
// queries/part3_indexes.js

db = db.getSiblingDB("spotify");

// дроп старих індексів, якщо такі були (крім _id)
db.tracks.dropIndexes();


// Завдання 1. Аналіз запиту та індексація
print("\n=== Завдання 1: ДО індексу ===");
let exp = db.tracks.find({
  track_genre: "pop",
  "audio_features.danceability": { $gte: 0.7 }
}).sort({ popularity: -1 }).explain("executionStats");

printjson(exp.queryPlanner.winningPlan);
print("nReturned: "         + exp.executionStats.nReturned);
print("totalKeysExamined: " + exp.executionStats.totalKeysExamined);
print("totalDocsExamined: " + exp.executionStats.totalDocsExamined);
print("executionTimeMillis: " + exp.executionStats.executionTimeMillis);

db.tracks.createIndex({ track_genre: 1, popularity: -1, "audio_features.danceability": 1 });

print("\n=== Завдання 1: ПІСЛЯ індексу ===");
exp = db.tracks.find({
  track_genre: "pop",
  "audio_features.danceability": { $gte: 0.7 }
}).sort({ popularity: -1 }).explain("executionStats");

printjson(exp.queryPlanner.winningPlan);
print("nReturned: "         + exp.executionStats.nReturned);
print("totalKeysExamined: " + exp.executionStats.totalKeysExamined);
print("totalDocsExamined: " + exp.executionStats.totalDocsExamined);
print("executionTimeMillis: " + exp.executionStats.executionTimeMillis);


// Завдання 2. Індекс для інших полів
db.tracks.createIndex({
  explicit: 1,
  "audio_features.instrumentalness": 1,
  "audio_features.speechiness": 1
});

print("\n=== Завдання 2: Індекс для інших полів ===");
exp = db.tracks.find({
  explicit: false,
  "audio_features.instrumentalness": { $gt: 0.5 },
  "audio_features.speechiness": { $lt: 0.1 }
}).explain("executionStats");

printjson(exp.queryPlanner.winningPlan);
print("nReturned: "         + exp.executionStats.nReturned);
print("totalKeysExamined: " + exp.executionStats.totalKeysExamined);
print("totalDocsExamined: " + exp.executionStats.totalDocsExamined);
