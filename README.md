# Maomishen Audio Cut

A lightweight, browser-based WAV audio editor for selecting, previewing, and exporting audio clips. All audio processing happens locally in your browser—your files are never uploaded to a server.

## Live Demo

Open the app on GitHub Pages:

**[https://lunagao.github.io/maomishen_audio_cut/](https://lunagao.github.io/maomishen_audio_cut/)**

## Features

- Open a local WAV file using the file picker or drag and drop
- View the audio waveform with time markers
- Drag across the waveform to create a selection
- Drag either selection edge to fine-tune the range
- Play only the selected range, with a visible playhead
- Stop playback manually or let it stop at the end of the selection
- Export the selected range as a 16-bit PCM WAV file
- Preserve the source audio's sample rate and channel count
- Select a new file at any time
- Use the app on desktop and mobile devices

## Usage

1. Open the [live demo](https://lunagao.github.io/maomishen_audio_cut/) or launch the app locally.
2. Choose a WAV file, or drop it onto the upload area. The entire file is selected by default.
3. Drag across the waveform to select a range. Drag the highlighted edges to adjust it.
4. Click **播放选区 (Play Selection)** to preview the range. Press **Space** to play or stop.
5. Click **保存选区 (Save Selection)** to download the clip as a WAV file.
6. Click **重新选择 (Select Another File)** to load a different audio file.

The interface is currently displayed in Chinese.

## Run Locally

No build step or package installation is required. You can open `index.html` directly in a modern browser.

Alternatively, serve the directory with a local web server:

```bash
python3 -m http.server 8000
```

Then visit [http://localhost:8000](http://localhost:8000).

## Project Structure

```text
.
├── index.html   # Page structure and controls
├── styles.css   # Responsive interface styles
├── app.js       # Waveform, selection, playback, and WAV export logic
└── favicon.ico  # Browser icon
```

## Technology

The app uses HTML, CSS, and vanilla JavaScript. Audio decoding and playback are powered by the Web Audio API, while waveform rendering uses the HTML Canvas API. Exported clips are encoded directly in the browser as WAV files.

## Browser Compatibility

A modern browser with Web Audio API and Canvas support is recommended, such as a recent version of Chrome, Edge, Firefox, or Safari.
