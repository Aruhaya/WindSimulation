# AeroSmoke Analyzer

A wind-tunnel smoke-streak aerodynamicity analyzer that evaluates wind-tunnel model images (or built-in sample cases) using streamline tracking, wake-to-object ratio, flow separation detection, and continuity-based velocity/pressure fields.

## Features
- **Upload any wind-tunnel smoke image** (drag-and-drop or file picker) or test with **4 built-in presets** (`Streamlined Airfoil`, `Fastback Car Profile`, `Circular Cylinder`, `Bluff Flat Plate`).
- **Flow & Polarity Controls**: Supports `Left → Right`, `Right → Left`, `Top → Bottom`, `Bottom → Top`, and bright-on-dark or dark-on-bright smoke.
- **Object Masking**: Auto-detects solid models or lets you paint/erase a custom model mask on the canvas.
- **Flow-Field Overlays**: Toggle Streamlines, Wake & Separation Zone, Model Bounds, Velocity (`V/V∞`), and Pressure Coefficient (`Cp`) heatmaps.
- **Aerodynamicity Score (0–100) & Verdict**: Grades flow quality (`A+`–`F`) across Wake Compactness, Laminar Coherence, Streamline Smoothness, and Flow Attachment, with engineering recommendations and PNG/JSON export.

## Run Locally
Serve the directory with any static HTTP server:
```sh
python -m http.server 8765
```
Then open `http://localhost:8765` in your browser.
