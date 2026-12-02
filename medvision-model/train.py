
import tensorflow as tf
from tensorflow.keras import layers

# Dataset paths
TRAIN_DIR = "datasets/Training"
TEST_DIR = "datasets/Testing"

# Model configuration
IMAGE_SIZE = (224, 224)
BATCH_SIZE = 16
SEED = 42

# Load training dataset
train_dataset = tf.keras.utils.image_dataset_from_directory(
    TRAIN_DIR,
    validation_split=0.2,
    subset="training",
    seed=SEED,
    image_size=IMAGE_SIZE,
    batch_size=BATCH_SIZE,
    label_mode="categorical"
)

# Load validation dataset
validation_dataset = tf.keras.utils.image_dataset_from_directory(
    TRAIN_DIR,
    validation_split=0.2,
    subset="validation",
    seed=SEED,
    image_size=IMAGE_SIZE,
    batch_size=BATCH_SIZE,
    label_mode="categorical"
)

# Load testing dataset
test_dataset = tf.keras.utils.image_dataset_from_directory(
    TEST_DIR,
    image_size=IMAGE_SIZE,
    batch_size=BATCH_SIZE,
    shuffle=False,
    label_mode="categorical"
)

# Class names
class_names = train_dataset.class_names

print("\nClasses:", class_names)

# Optimize dataset loading without caching all images in RAM
AUTOTUNE = tf.data.AUTOTUNE

train_dataset = train_dataset.prefetch(AUTOTUNE)
validation_dataset = validation_dataset.prefetch(AUTOTUNE)
test_dataset = test_dataset.prefetch(AUTOTUNE)

# Verify dataset
for images, labels in train_dataset.take(1):
    print("\nImage batch shape:", images.shape)
    print("Label batch shape:", labels.shape)

print("\nDataset preparation completed!")

# ==========================================
# STEP 2: BUILD MOBILENETV2 MODEL
# ==========================================

from tensorflow.keras.applications import MobileNetV2
from tensorflow.keras.applications.mobilenet_v2 import preprocess_input
from tensorflow.keras import Model

# Load pretrained MobileNetV2
base_model = MobileNetV2(
    weights="imagenet",
    include_top=False,
    input_shape=(224, 224, 3)
)

# Freeze pretrained layers
# Data Augmentation
data_augmentation = tf.keras.Sequential([
    layers.RandomRotation(0.05),
    layers.RandomZoom(0.10),
    layers.RandomTranslation(0.05, 0.05),
])
base_model.trainable = False

# Build custom classification model
inputs = layers.Input(shape=(224, 224, 3))

# Preprocess images for MobileNetV2
x = layers.Rescaling(
    scale=1./127.5,
    offset=-1
)(inputs)
# Apply augmentation during training
x = data_augmentation(x)
# Extract image features
x = base_model(x, training=False)

# Classification layers
x = layers.GlobalAveragePooling2D()(x)
x = layers.Dropout(0.3)(x)

outputs = layers.Dense(
    4,
    activation="softmax"
)(x)

# Create final model
model = Model(inputs, outputs)

# Compile model
model.compile(
    optimizer=tf.keras.optimizers.Adam(learning_rate=0.0001),
    loss="categorical_crossentropy",
    metrics=["accuracy"]
)

# Display architecture
model.summary()

print("\nMobileNetV2 model created successfully!")

# ==========================================
# STEP 3: TRAIN THE MODEL
# ==========================================

EPOCHS = 10

history = model.fit(
    train_dataset,
    validation_data=validation_dataset,
    epochs=EPOCHS
)
# base_model.trainable = True
# ==========================================
# STEP 4: FINE-TUNING MOBILENETV2
# ==========================================

print("\nStarting MobileNetV2 Fine-Tuning...")

# Unfreeze the pretrained model
base_model.trainable = True

# Freeze all except the last 30 layers

for layer in base_model.layers[:-30]:
    layer.trainable = False

# Keep Batch Normalization layers frozen
for layer in base_model.layers:
    if isinstance(layer, layers.BatchNormalization):
        layer.trainable = False

# Compile with a smaller learning rate
model.compile(
    optimizer=tf.keras.optimizers.Adam(learning_rate=0.00001),
    loss="categorical_crossentropy",
    metrics=["accuracy"]
)

# Train for 5 additional epochs
fine_tune_history = model.fit(
    train_dataset,
    validation_data=validation_dataset,
    epochs=5
)

print("\nFine-Tuning Completed!")
# ==========================================
# SAVE TRAINING HISTORY
# ==========================================

import json

with open("models/training_history.json", "w") as f:
    json.dump(history.history, f)

print("Training history saved successfully!")
import matplotlib.pyplot as plt

plt.figure(figsize=(12, 5))

plt.subplot(1, 2, 1)
plt.plot(history.history["accuracy"], label="Training Accuracy")
plt.plot(history.history["val_accuracy"], label="Validation Accuracy")
plt.title("Model Accuracy")
plt.xlabel("Epoch")
plt.ylabel("Accuracy")
plt.legend()
plt.grid()

plt.subplot(1, 2, 2)
plt.plot(history.history["loss"], label="Training Loss")
plt.plot(history.history["val_loss"], label="Validation Loss")
plt.title("Model Loss")
plt.xlabel("Epoch")
plt.ylabel("Loss")
plt.legend()
plt.grid()

plt.tight_layout()
plt.savefig("models/training_performance.png")
plt.show()
print("\nModel training completed!")

# ==========================================
# STEP 4: TEST AND SAVE THE MODEL
# ==========================================

# Evaluate on unseen testing images
test_loss, test_accuracy = model.evaluate(test_dataset)

print("\n========== TEST RESULTS ==========")
print(f"Test Loss: {test_loss:.4f}")
print(f"Test Accuracy: {test_accuracy * 100:.2f}%")

# Save trained model
model.save("models/medvision_brain_mri_finetuned.keras")
print("\nFine-tuned model saved successfully!")
print("\nModel saved successfully!")
