
import tensorflow as tf
import numpy as np
import pandas as pd
import matplotlib.pyplot as plt

from sklearn.metrics import (
    accuracy_score,
    precision_score,
    recall_score,
    f1_score
)

from tensorflow.keras.applications.mobilenet_v2 import preprocess_input

# ==========================================
# STEP 1: CONFIGURATION
# ==========================================

TEST_DIR = "datasets/Testing"
IMAGE_SIZE = (224, 224)
BATCH_SIZE = 16

# ==========================================
# STEP 2: LOAD TEST DATASET
# ==========================================

test_dataset = tf.keras.utils.image_dataset_from_directory(
    TEST_DIR,
    image_size=IMAGE_SIZE,
    batch_size=BATCH_SIZE,
    shuffle=False,
    label_mode="categorical"
)

class_names = test_dataset.class_names

print("\nClasses:", class_names)

# ==========================================
# STEP 3: LOAD SAVED MODELS
# ==========================================

models = {
    "Baseline": "models/medvision_brain_mri_baseline.keras",
    "Augmented": "models/medvision_brain_mri_augmented.keras",
    "Fine-Tuned": "models/medvision_brain_mri_finetuned.keras"
}

# ==========================================
# STEP 4: EVALUATE EACH MODEL
# ==========================================

results = []

for model_name, model_path in models.items():

    print(f"\nEvaluating {model_name} Model...")

    model = tf.keras.models.load_model(
        model_path,
        custom_objects={"preprocess_input": preprocess_input}
    )

    y_true = []
    y_pred = []

    for images, labels in test_dataset:
        predictions = model.predict(images, verbose=0)

        y_true.extend(np.argmax(labels.numpy(), axis=1))
        y_pred.extend(np.argmax(predictions, axis=1))

    accuracy = accuracy_score(y_true, y_pred)
    precision = precision_score(
        y_true, y_pred, average="macro", zero_division=0
    )
    recall = recall_score(
        y_true, y_pred, average="macro", zero_division=0
    )
    f1 = f1_score(
        y_true, y_pred, average="macro", zero_division=0
    )

    results.append({
        "Model": model_name,
        "Accuracy": accuracy * 100,
        "Precision": precision * 100,
        "Recall": recall * 100,
        "F1 Score": f1 * 100
    })

    print(f"{model_name} Accuracy: {accuracy * 100:.2f}%")

    del model

# ==========================================
# STEP 5: DISPLAY COMPARISON
# ==========================================

df = pd.DataFrame(results)

print("\n========== MODEL COMPARISON ==========")
print(df.round(2).to_string(index=False))

df.to_csv("models/model_comparison.csv", index=False)

# ==========================================
# STEP 6: VISUALIZE RESULTS
# ==========================================

df_plot = df.set_index("Model")

df_plot.plot(
    kind="bar",
    figsize=(11, 6),
    ylim=(0, 100)
)

plt.title("MedVision - Model Performance Comparison")
plt.ylabel("Score (%)")
plt.xlabel("Model")
plt.xticks(rotation=0)
plt.legend(loc="lower right")
plt.grid(axis="y")
plt.tight_layout()

plt.savefig("models/model_comparison.png")
plt.show()

print("\nComparison completed successfully!")
