
import tensorflow as tf
import numpy as np

from sklearn.metrics import classification_report, confusion_matrix

# Configuration
TEST_DIR = "datasets/Testing"
MODEL_PATH = "models/medvision_brain_mri_finetuned.keras"

# Load testing dataset
test_dataset = tf.keras.utils.image_dataset_from_directory(
    TEST_DIR,
    image_size=(224, 224),
    batch_size=16,
    shuffle=False,
    label_mode="categorical"
)

class_names = test_dataset.class_names

# Load the already trained model
from tensorflow.keras.applications.mobilenet_v2 import preprocess_input

model = tf.keras.models.load_model(
    MODEL_PATH,
    custom_objects={"preprocess_input": preprocess_input}
)

# Evaluate model
test_loss, test_accuracy = model.evaluate(test_dataset)

print("\nTest Accuracy:", round(test_accuracy * 100, 2), "%")
print("Test Loss:", round(test_loss, 4))

# Actual labels
y_true = np.concatenate([
    np.argmax(labels.numpy(), axis=1)
    for images, labels in test_dataset
])

# Predicted labels
predictions = model.predict(test_dataset)
y_pred = np.argmax(predictions, axis=1)

# Classification report
print("\nCLASSIFICATION REPORT")
print(classification_report(
    y_true,
    y_pred,
    target_names=class_names
))

# Confusion matrix
print("\nCONFUSION MATRIX")
print(confusion_matrix(y_true, y_pred))
