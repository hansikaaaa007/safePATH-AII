import os
import joblib
import pandas as pd

from sklearn.ensemble import ExtraTreesRegressor
from sklearn.model_selection import train_test_split
from sklearn.metrics import mean_absolute_error, r2_score


# -----------------------------
# 1. LOAD DATASET
# -----------------------------

DATA_PATH = "data/bengaluru_safepath_database.csv"
MODEL_PATH = "model/safety_model.pkl"

dataset = pd.read_csv(DATA_PATH)

print("Dataset loaded successfully!")
print("Total records:", len(dataset))
print("Columns:", dataset.columns.tolist())


# -----------------------------
# 2. SELECT ML FEATURES
# -----------------------------

features = [
    "crime_rate",
    "accident_rate",
    "env_factor",
    "population",
    "traffic",
    "time_risk_factor",
    "zone_pressure_index"
]

target = "safety_score"


# Check required columns
required_columns = features + [target]

missing_columns = [
    column for column in required_columns
    if column not in dataset.columns
]

if missing_columns:
    raise ValueError(
        f"Missing columns in dataset: {missing_columns}"
    )


# -----------------------------
# 3. PREPARE DATA
# -----------------------------

X = dataset[features]
y = dataset[target]

X_train, X_test, y_train, y_test = train_test_split(
    X,
    y,
    test_size=0.20,
    random_state=42
)

print("\nTraining records:", len(X_train))
print("Testing records:", len(X_test))


# -----------------------------
# 4. CREATE ML MODEL
# -----------------------------

model = ExtraTreesRegressor(
    n_estimators=200,
    random_state=42,
    n_jobs=-1
)


# -----------------------------
# 5. TRAIN MODEL
# -----------------------------

print("\nTraining SafePath AI model...")

model.fit(X_train, y_train)

print("Training completed!")


# -----------------------------
# 6. TEST MODEL
# -----------------------------

predictions = model.predict(X_test)

mae = mean_absolute_error(
    y_test,
    predictions
)

r2 = r2_score(
    y_test,
    predictions
)

print("\nMODEL PERFORMANCE")
print("-----------------")
print("MAE:", round(mae, 4))
print("R2 Score:", round(r2, 4))
print("Accuracy approximation:", round(r2 * 100, 2), "%")


# -----------------------------
# 7. FEATURE IMPORTANCE
# -----------------------------

importance = pd.DataFrame({
    "Feature": features,
    "Importance": model.feature_importances_
})

importance = importance.sort_values(
    by="Importance",
    ascending=False
)

print("\nFEATURE IMPORTANCE")
print("------------------")
print(importance.to_string(index=False))


# -----------------------------
# 8. SAVE MODEL
# -----------------------------

os.makedirs("model", exist_ok=True)

model_data = {
    "model": model,
    "features": features
}

joblib.dump(
    model_data,
    MODEL_PATH
)

print("\nSUCCESS!")
print("Model saved at:", MODEL_PATH)