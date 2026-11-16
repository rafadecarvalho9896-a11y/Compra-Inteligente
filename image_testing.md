## TEST AGENT PROMPT – IMAGE INTEGRATION RULES ##
- Always use base64-encoded / real images (JPEG, PNG, WEBP only). No SVG/BMP/HEIC.
- Do not upload blank, solid-color, or uniform images; images must have real visual features (e.g. a rendered supermarket flyer with product names and prices).
- Re-detect MIME after transformations. Extract first frame of animated images. Resize large images.
