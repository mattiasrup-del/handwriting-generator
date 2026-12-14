# Handwriting Generator

A beautiful web-based tool that converts PDF text into realistic handwritten style. Perfect for creating personalized documents, notes, and plots with a human touch.

![Handwriter Interface](https://raw.githubusercontent.com/mattiasrupcar/handwriting-generator/main/screenshot.png)

## Features

- **PDF Input**: Upload any PDF document
- **Realistic Handwriting**: 16+ handwriting fonts to choose from
- **Custom Fonts**: Load your own handwriting font (from calligraphr.com)
- **Adjustable Parameters**:
  - Font size, messiness, slant
  - Margin jitter, line-pitch drift, baseline tilt
  - Micro-tremor, size variation, baseline waver
  - Pen pressure and width
- **Multiple Output Formats**: SVG (for plotters), PNG, PDF
- **Offline-First**: Works completely offline after initial load
- **Beautiful GUI**: Dark-themed interface with live preview

## How to Use

1. Open `Handwriter.html` in your browser
2. Drag and drop a PDF file or click to select one
3. Choose a handwriting font from the dropdown
4. Adjust settings to customize the handwriting style
5. Preview on the right side
6. Download as SVG, PNG, or PDF

## Custom Fonts

To use your own handwriting:

1. Create a font at [calligraphr.com](https://www.calligraphr.com)
2. Upload the .ttf/.otf file in the app
3. Your custom font will be available for selection

## Technical Details

- **Engine**: Pure JavaScript - no server-side processing
- **PDF Parsing**: Uses pdf.js library
- **SVG Generation**: Creates plotter-ready SVG with optimized stroke order
- **Font Rendering**: Converts font glyphs to single-line pen strokes using skeletonization

## License

MIT License - see [LICENSE](LICENSE) for details.

## Credits

Original concept and engine by [Hendrik Erz](https://github.com/erz).
