
import React, { useState } from "react";

export default function ImageAnalysisPage() {
  const [file, setFile] = useState(null);
  const [preview, setPreview] = useState(null);
  const [result, setResult] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const handleFileChange = (e) => {
    const selectedFile = e.target.files[0];

    if (!selectedFile) return;

    if (!selectedFile.type.startsWith("image/")) {
      setError("Please select a valid image.");
      return;
    }

    setFile(selectedFile);
    setPreview(URL.createObjectURL(selectedFile));
    setResult(null);
    setError("");
  };

  const handleAnalysis = async () => {
    if (!file) {
      setError("Please upload an MRI image first.");
      return;
    }

    setLoading(true);
    setError("");
    setResult(null);

    try {
      const formData = new FormData();
      formData.append("file", file);

      const response = await fetch(
        "http://127.0.0.1:8001/predict",
        {
          method: "POST",
          body: formData,
        }
      );

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.detail || "Prediction failed.");
      }

      setResult(data);
    } catch (err) {
      setError(err.message || "Unable to connect to the AI server.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div style={{ maxWidth: "850px", margin: "40px auto", padding: "25px" }}>
      <h1>Brain MRI Analysis</h1>
      <p>
        Upload a brain MRI image to get an AI-generated research prediction.
      </p>

      <div style={{
        border: "2px dashed #999",
        borderRadius: "12px",
        padding: "30px",
        textAlign: "center",
        marginTop: "25px"
      }}>
        <input
          type="file"
          accept="image/*"
          onChange={handleFileChange}
        />

        {preview && (
          <div style={{ marginTop: "20px" }}>
            <img
              src={preview}
              alt="MRI preview"
              style={{
                maxWidth: "100%",
                maxHeight: "300px",
                borderRadius: "10px"
              }}
            />
          </div>
        )}
      </div>

      <button
        onClick={handleAnalysis}
        disabled={!file || loading}
        style={{
          marginTop: "20px",
          padding: "12px 25px",
          background: "#2563eb",
          color: "white",
          border: "none",
          borderRadius: "8px",
          cursor: "pointer"
        }}
      >
        {loading ? "Analyzing..." : "Analyze MRI"}
      </button>

      {error && (
        <p style={{ color: "red", marginTop: "15px" }}>{error}</p>
      )}

      {result && (
        <div style={{
          marginTop: "25px",
          padding: "20px",
          border: "1px solid #ddd",
          borderRadius: "10px"
        }}>
          <h2>Analysis Result</h2>
          <p>
            <strong>Predicted Class:</strong> {result.predicted_class}
          </p>
          <p>
            <strong>Confidence:</strong> {result.confidence}%
          </p>
          <p style={{ color: "#b45309" }}>
            {result.disclaimer}
          </p>
        </div>
      )}
    </div>
  );
}
