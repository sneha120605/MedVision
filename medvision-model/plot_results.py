
import matplotlib.pyplot as plt
import seaborn as sns
import numpy as np

# Confusion matrix from evaluate.py
cm = [
    [268, 70, 29, 33],
    [16, 279, 32, 73],
    [1, 9, 388, 2],
    [2, 0, 0, 398]
]

class_names = [
    "Glioma",
    "Meningioma",
    "No Tumor",
    "Pituitary"
]

plt.figure(figsize=(8, 6))

sns.heatmap(
    cm,
    annot=True,
    fmt="d",
    cmap="Blues",
    xticklabels=class_names,
    yticklabels=class_names
)

plt.title("MedVision - Confusion Matrix")
plt.xlabel("Predicted Class")
plt.ylabel("Actual Class")
plt.tight_layout()

plt.savefig("models/confusion_matrix.png", dpi=300)
plt.show()

print("Confusion matrix saved successfully!")
