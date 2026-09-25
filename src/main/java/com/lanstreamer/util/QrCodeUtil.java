package com.lanstreamer.util;

import com.google.zxing.BarcodeFormat;
import com.google.zxing.EncodeHintType;
import com.google.zxing.common.BitMatrix;
import com.google.zxing.qrcode.QRCodeWriter;
import com.google.zxing.qrcode.decoder.ErrorCorrectionLevel;

import java.util.EnumMap;
import java.util.Map;

public final class QrCodeUtil {

    private QrCodeUtil() {
        // Prevent instantiation
    }

    /**
     * Generates a terminal-friendly, aspect-ratio-corrected QR code using
     * half-block Unicode characters (▀, ▄, █) to render two vertical dots per character row.
     * Inverted for dark terminal backgrounds to match standard QR contrast.
     */
    public static String generateAsciiQr(String text, int width, int height) {
        try {
            Map<EncodeHintType, Object> hints = new EnumMap<>(EncodeHintType.class);
            hints.put(EncodeHintType.CHARACTER_SET, "UTF-8");
            hints.put(EncodeHintType.ERROR_CORRECTION, ErrorCorrectionLevel.M);
            hints.put(EncodeHintType.MARGIN, 2);

            QRCodeWriter qrCodeWriter = new QRCodeWriter();
            BitMatrix bitMatrix = qrCodeWriter.encode(text, BarcodeFormat.QR_CODE, width, height, hints);

            int matrixWidth = bitMatrix.getWidth();
            int matrixHeight = bitMatrix.getHeight();
            StringBuilder sb = new StringBuilder();

            // Process two vertical rows at a time
            for (int y = 0; y < matrixHeight; y += 2) {
                for (int x = 0; x < matrixWidth; x++) {
                    boolean top = bitMatrix.get(x, y);
                    boolean bottom = (y + 1 < matrixHeight) && bitMatrix.get(x, y + 1);

                    // On dark terminals: false (white background) should display as solid white,
                    // true (black module) should display as background/space.
                    if (!top && !bottom) {
                        sb.append("\u2588"); // Both white -> solid white block
                    } else if (!top && bottom) {
                        sb.append("\u2580"); // Top white, bottom black -> upper half block
                    } else if (top && !bottom) {
                        sb.append("\u2584"); // Top black, bottom white -> lower half block
                    } else {
                        sb.append(" ");      // Both black -> dark background
                    }
                }
                sb.append(System.lineSeparator());
            }

            return sb.toString();
        } catch (Exception e) {
            return "[Error generating ASCII QR Code: " + e.getMessage() + "]";
        }
    }
}