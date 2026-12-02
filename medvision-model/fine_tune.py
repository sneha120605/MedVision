
import tensorflow as tf
from tensorflow.keras import layers
import matplotlib.pyplot as plt
import json

# ==========================================
# STEP 1: CONFIGURATION
# ==========================================

TRAIN_DIR = "datasets/Training"
TEST_DIR = "datasets/Testing"

IMAGE_SIZE = (224, 224)
BATCH_SIZE = 16
SEED = 42

# ==========================================
# STEP 2: LOAD DATASETS
# ==========================================

train_dataset = tf.keras.utils.image_dataset_from_directory(
    TRAIN_DIR,
    validation_split=0.2,
    subset="training",
    seed=SEED,
    image_size=IMAGE_SIZE,
    batch_size=BATCH_SIZE,
    label_mode="categorical"
)

validation_dataset = tf.keras.utils.image_dataset_from_directory(
    TRAIN_DIR,
    validation_split=0.2,
    subset="validation",
    seed=SEED,
    image_size=IMAGE_SIZE,
    batch_size=BATCH_SIZE,
    label_mode="categorical"
)

test_dataset = tf.keras.utils.image_dataset_from_directory(
    TEST_DIR,
    image_size=IMAGE_SIZE,
    batch_size=BATCH_SIZE,
    shuffle=False,
    label_mode="categorical"
)

class_names = train_dataset.class_names
print("\nClasses:", class_names)

AUTOTUNE = tf.data.AUTOTUNE

train_dataset = train_dataset.prefetch(AUTOTUNE)
validation_dataset = validation_dataset.prefetch(AUTOTUNE)
test_dataset = test_dataset.prefetch(AUTOTUNE)

# ==========================================
# STEP 3: LOAD AUGMENTED MODEL
# ==========================================

model = tf.keras.models.load_model(
    "models/medvision_brain_mri_augmented.keras"
)

print("\nAugmented model loaded successfully!")

# Get the nested MobileNetV2 model
base_model = model.get_layer("mobilenetv2_1.00_224")

# ==========================================
# STEP 4: FINE-TUNING
# ==========================================

base_model.trainable = True

# Freeze all except the last 30 internal layers
for layer in base_model.layers[:-30]:
    layer.trainable = False

# Keep Batch Normalization layers frozen
for layer in base_model.layers:
    if isinstance(layer, layers.BatchNormalization):
        layer.trainable = False

print("\nTrainable MobileNetV2 layers:",
      sum(layer.trainable for layer in base_model.layers))

# Compile with a lower learning rate
model.compile(
    optimizer=tf.keras.optimizers.Adam(
        learning_rate=0.00001
    ),
    loss="categorical_crossentropy",
    metrics=["accuracy"]
)

# ==========================================
# STEP 5: FINE-TUNE MODEL
# ==========================================

fine_tune_history = model.fit(
    train_dataset,
    validation_data=validation_dataset,
    epochs=5
)

print("\nFine-Tuning Completed!")

# ==========================================
# STEP 6: SAVE TRAINING HISTORY
# ==========================================

with open("models/fine_tune_history.json", "w") as f:
    json.dump(fine_tune_history.history, f)

# ==========================================
# STEP 7: PLOT PERFORMANCE
# ==========================================

plt.figure(figsize=(12, 5))

plt.subplot(1, 2, 1)
plt.plot(fine_tune_history.history["accuracy"],
         label="Training Accuracy")
plt.plot(fine_tune_history.history["val_accuracy"],
         label="Validation Accuracy")
plt.title("Fine-Tuning Accuracy")
plt.xlabel("Epoch")
plt.ylabel("Accuracy")
plt.legend()
plt.grid()

plt.subplot(1, 2, 2)
plt.plot(fine_tune_history.history["loss"],
         label="Training Loss")
plt.plot(fine_tune_history.history["val_loss"],
         label="Validation Loss")
plt.title("Fine-Tuning Loss")
plt.xlabel("Epoch")
plt.ylabel("Loss")
plt.legend()
plt.grid()

plt.tight_layout()
plt.savefig("models/fine_tuning_performance.png")
plt.show()

# ==========================================
# STEP 8: EVALUATE MODEL
# ==========================================

test_loss, test_accuracy = model.evaluate(test_dataset)

print("\n========== FINE-TUNED TEST RESULTS ==========")
print(f"Test Loss: {test_loss:.4f}")
print(f"Test Accuracy: {test_accuracy * 100:.2f}%")

# ==========================================
# STEP 9: SAVE FINE-TUNED MODEL
# ==========================================

model.save("models/medvision_brain_mri_finetuned.keras")

print("\nFine-tuned model saved successfully!")
