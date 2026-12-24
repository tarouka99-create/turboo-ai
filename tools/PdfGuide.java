import java.awt.*;
import java.awt.image.*;
import java.awt.geom.*;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.util.*;
import java.util.List;
import javax.imageio.IIOImage;
import javax.imageio.ImageIO;
import javax.imageio.ImageWriteParam;
import javax.imageio.ImageWriter;
import javax.imageio.stream.FileImageOutputStream;

/**
 * Renders docs/guide-blocks.txt into A4 page images.
 *
 * Java's AWT text layout performs Arabic shaping and bidi reordering natively
 * (verified: joined forms and the lam-alef ligature are produced), which is why
 * this renderer is used instead of a PDF text engine — no PDF tool with Arabic
 * shaping exists in this environment.
 *
 * Output: <outdir>/page-000.jpg ... at SCALE x 72 DPI.
 */
public class PdfGuide {

    // A4 in points
    static final float PW = 595.276f, PH = 841.89f;
    static final float SCALE = 2.6f;               // ~187 DPI
    static final float ML = 46, MR = 46, MT = 44, MB = 42;
    static final float CW = PW - ML - MR;

    static final Color ACCENT = new Color(0xD9, 0x77, 0x57);
    static final Color ACCENT_SOFT = new Color(0xF7, 0xE7, 0xDF);
    static final Color INK = new Color(0x1B, 0x18, 0x15);
    static final Color MUTED = new Color(0x5D, 0x55, 0x4E);
    static final Color LINE = new Color(0xE2, 0xDA, 0xD3);
    static final Color CODEBG = new Color(0xF6, 0xF2, 0xEE);
    static final Color NOTE_BG = new Color(0xF3, 0xF7, 0xFB), NOTE_BAR = new Color(0x2F, 0x6F, 0xB3);
    static final Color WARN_BG = new Color(0xFD, 0xF4, 0xE7), WARN_BAR = new Color(0xB8, 0x76, 0x10);
    static final Color TIP_BG = new Color(0xF0, 0xF8, 0xF3), TIP_BAR = new Color(0x2E, 0x7D, 0x4F);

    static Font body, bodyBold, h1f, h2f, monof, coverTitle, coverSub;

    final List<BufferedImage> pages = new ArrayList<>();
    BufferedImage page;
    Graphics2D g;
    float y;
    int pageNo = 0;

    // ---------- page management ----------
    void newPage() {
        page = new BufferedImage(Math.round(PW * SCALE), Math.round(PH * SCALE), BufferedImage.TYPE_INT_RGB);
        g = page.createGraphics();
        g.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON);
        g.setRenderingHint(RenderingHints.KEY_TEXT_ANTIALIASING, RenderingHints.VALUE_TEXT_ANTIALIAS_ON);
        g.setRenderingHint(RenderingHints.KEY_STROKE_CONTROL, RenderingHints.VALUE_STROKE_PURE);
        g.scale(SCALE, SCALE);
        g.setColor(Color.WHITE);
        g.fillRect(0, 0, (int) PW + 1, (int) PH + 1);
        g.setColor(INK);
        pages.add(page);
        pageNo = pages.size();
        y = MT;
    }

    boolean ensure(float h) {
        if (y + h > PH - MB) { newPage(); return true; }
        return false;
    }

    void forceBreak() {
        if (y > MT + 2) newPage();
    }

    // ---------- text helpers ----------
    static boolean isRtl(String s) {
        for (int i = 0; i < s.length(); ) {
            int cp = s.codePointAt(i);
            if ((cp >= 0x0590 && cp <= 0x08FF) || (cp >= 0xFB1D && cp <= 0xFDFF) || (cp >= 0xFE70 && cp <= 0xFEFF)) return true;
            i += Character.charCount(cp);
        }
        return false;
    }

    static FontMetrics fm(Graphics2D g, Font f) { return g.getFontMetrics(f); }

    /** Greedy word wrap; hard-splits tokens that cannot fit on their own. */
    List<String> wrap(String text, Font f, float width) {
        FontMetrics m = fm(g, f);
        List<String> out = new ArrayList<>();
        if (text == null) return out;
        for (String para : text.split("\n")) {
            String[] words = para.trim().split("\\s+");
            if (words.length == 1 && words[0].isEmpty()) { out.add(""); continue; }
            StringBuilder cur = new StringBuilder();
            for (String w : words) {
                String trial = cur.length() == 0 ? w : cur + " " + w;
                if (m.stringWidth(trial) <= width || cur.length() == 0) {
                    if (m.stringWidth(trial) > width) {
                        // single oversized token: split by characters
                        String rest = trial;
                        while (m.stringWidth(rest) > width && rest.length() > 1) {
                            int cut = rest.length();
                            while (cut > 1 && m.stringWidth(rest.substring(0, cut)) > width) cut--;
                            out.add(rest.substring(0, cut));
                            rest = rest.substring(cut);
                        }
                        cur = new StringBuilder(rest);
                    } else {
                        cur = new StringBuilder(trial);
                    }
                } else {
                    out.add(cur.toString());
                    cur = new StringBuilder(w);
                }
            }
            if (cur.length() > 0) out.add(cur.toString());
        }
        return out;
    }

    void drawLine(String s, Font f, Color c, float lineY, boolean rtl, float rightX, float leftX) {
        g.setFont(f);
        g.setColor(c);
        if (rtl) {
            float w = fm(g, f).stringWidth(s);
            g.drawString(s, rightX - w, lineY);
        } else {
            g.drawString(s, leftX, lineY);
        }
    }

    float lineH(Font f, float mult) { return fm(g, f).getAscent() + fm(g, f).getDescent() + (f.getSize() * (mult - 1f)); }

    // ---------- block renderers ----------
    void h1(String text) {
        forceBreak();
        float lh = lineH(h1f, 1.5f);
        ensure(lh + 22);
        y += 6;
        g.setFont(h1f);
        String num = "";
        int i = text.indexOf("  ");
        if (i > 0 && i <= 3) { num = text.substring(0, i); text = text.substring(i + 2); }
        float x = PW - MR;
        g.setColor(INK);
        float tw = fm(g, h1f).stringWidth(text);
        g.drawString(text, x - tw, y + fm(g, h1f).getAscent());
        if (!num.isEmpty()) {
            g.setColor(ACCENT);
            float nw = fm(g, h1f).stringWidth(num);
            g.drawString(num, x - tw - 10 - nw, y + fm(g, h1f).getAscent());
        }
        y += lh;
        g.setColor(ACCENT);
        g.setStroke(new BasicStroke(2.2f, BasicStroke.CAP_BUTT, BasicStroke.JOIN_MITER));
        g.draw(new Line2D.Float(ML, y + 2, PW - MR, y + 2));
        y += 14;
    }

    void h2(String text) {
        ensure(lineH(h2f, 1.5f) + 8);
        y += 8;
        g.setFont(h2f);
        g.setColor(ACCENT);
        g.drawString(text, PW - MR - fm(g, h2f).stringWidth(text), y + fm(g, h2f).getAscent());
        y += lineH(h2f, 1.5f) + 2;
    }

    void para(String text) {
        List<String> lines = wrap(text, body, CW);
        float lh = lineH(body, 1.72f);
        for (String ln : lines) {
            ensure(lh);
            boolean rtl = isRtl(ln);
            drawLine(ln, body, INK, y + fm(g, body).getAscent(), rtl, PW - MR, ML);
            y += lh;
        }
        y += 5;
    }

    void bullet(String text, String marker) {
        List<String> lines = wrap(text, body, CW - 16);
        float lh = lineH(body, 1.72f);
        ensure(lh * Math.min(lines.size(), 2));
        float startY = y;
        g.setFont(body);
        g.setColor(ACCENT);
        g.drawString(marker, PW - MR - fm(g, body).stringWidth(marker), y + fm(g, body).getAscent());
        for (String ln : lines) {
            ensure(lh);
            boolean rtl = isRtl(ln);
            drawLine(ln, body, INK, y + fm(g, body).getAscent(), rtl, PW - MR - 16, ML);
            y += lh;
        }
        y += 2;
    }

    void code(List<String> lines) {
        if (lines.isEmpty()) return;
        float lh = lineH(monof, 1.55f);
        // break the block across pages when needed, keeping the frame per page
        int i = 0;
        while (i < lines.size()) {
            int fit = (int) ((PH - MB - y - 12) / lh);
            if (fit < 2) { newPage(); continue; }
            int take = Math.min(fit, lines.size() - i);
            float boxH = take * lh + 11;
            ensure(boxH);
            g.setColor(CODEBG);
            g.fill(new RoundRectangle2D.Float(ML, y, CW, boxH, 4, 4));
            g.setColor(ACCENT);
            g.fill(new RoundRectangle2D.Float(ML, y, 3.2f, boxH, 2, 2));
            float ty = y + 6;
            for (int k = 0; k < take; k++) {
                String ln = lines.get(i + k);
                g.setFont(monof);
                g.setColor(INK);
                g.drawString(ln, ML + 9, ty + fm(g, monof).getAscent());
                ty += lh;
            }
            y += boxH + 8;
            i += take;
        }
    }

    void table(String[] rows) {
        if (rows.length == 0) return;
        String[][] cells = new String[rows.length][];
        for (int r = 0; r < rows.length; r++) cells[r] = rows[r].split(";;", -1);
        int cols = 1;
        for (String[] r : cells) cols = Math.max(cols, r.length);

        float[] frac;
        if (cols == 2) frac = new float[]{0.36f, 0.64f};
        else if (cols == 3) frac = new float[]{0.20f, 0.26f, 0.54f};
        else { frac = new float[cols]; for (int i = 0; i < cols; i++) frac[i] = 1f / cols; }

        float lh = lineH(body, 1.5f);
        float pad = 5, vpad = 4;

        for (int r = 0; r < cells.length; r++) {
            String[] row = cells[r];
            List<List<String>> wrapped = new ArrayList<>();
            int maxLines = 1;
            for (int c = 0; c < cols; c++) {
                String txt = c < row.length ? row[c] : "";
                List<String> w = wrap(txt, body, CW * frac[c] - pad * 2);
                wrapped.add(w);
                maxLines = Math.max(maxLines, w.size());
            }
            float rowH = maxLines * lh + vpad * 2;

            if (y + rowH > PH - MB) {
                newPage();
                // repeat the header row on the new page
                if (r > 0) {
                    List<List<String>> hw = new ArrayList<>();
                    int hm = 1;
                    for (int c = 0; c < cols; c++) {
                        List<String> w = wrap(c < cells[0].length ? cells[0][c] : "", bodyBold, CW * frac[c] - pad * 2);
                        hw.add(w); hm = Math.max(hm, w.size());
                    }
                    y = drawRow(hw, frac, lh, pad, vpad, hm, true);
                }
            }

            boolean header = (r == 0);
            if (header) {
                y = drawRow(wrapped, frac, lh, pad, vpad, maxLines, true);
            } else {
                y = drawRow(wrapped, frac, lh, pad, vpad, maxLines, false);
            }
        }
        y += 8;
    }

    float drawRow(List<List<String>> wrapped, float[] frac, float lh, float pad, float vpad, int maxLines, boolean header) {
        float rowH = maxLines * lh + vpad * 2;
        if (header) {
            g.setColor(ACCENT_SOFT);
            g.fill(new Rectangle2D.Float(ML, y, CW, rowH));
        }
        float x = PW - MR; // RTL: start at the right edge
        for (int c = 0; c < frac.length; c++) {
            float w = CW * frac[c];
            List<String> lines = c < wrapped.size() ? wrapped.get(c) : List.of();
            float ty = y + vpad;
            for (String ln : lines) {
                g.setFont(header ? bodyBold : body);
                g.setColor(header ? INK : INK);
                boolean rtl = isRtl(ln);
                if (rtl) {
                    float tw = fm(g, header ? bodyBold : body).stringWidth(ln);
                    g.drawString(ln, x - pad - tw, ty + fm(g, body).getAscent());
                } else {
                    g.drawString(ln, x - w + pad, ty + fm(g, body).getAscent());
                }
                ty += lh;
            }
            // cell border
            g.setColor(LINE);
            g.setStroke(new BasicStroke(0.6f));
            g.draw(new Line2D.Float(x, y, x, y + rowH));
            x -= w;
        }
        g.setColor(LINE);
        g.setStroke(new BasicStroke(0.6f));
        g.draw(new Line2D.Float(ML, y, PW - MR, y));
        g.draw(new Line2D.Float(ML, y + rowH, PW - MR, y + rowH));
        g.draw(new Line2D.Float(ML, y, ML, y + rowH));
        return y + rowH;
    }

    void callout(String type, String title, String text) {
        Color bg = type.equals("warn") ? WARN_BG : type.equals("tip") ? TIP_BG : NOTE_BG;
        Color bar = type.equals("warn") ? WARN_BAR : type.equals("tip") ? TIP_BAR : NOTE_BAR;
        float inner = CW - 20;
        List<String> tl = title.isEmpty() ? List.of() : wrap(title, bodyBold, inner);
        List<String> lines = wrap(text, body, inner);
        float lh = lineH(body, 1.62f);
        float boxH = (tl.size() + lines.size()) * lh + 16;
        ensure(boxH);
        g.setColor(bg);
        g.fill(new RoundRectangle2D.Float(ML, y, CW, boxH, 5, 5));
        g.setColor(bar);
        g.fill(new RoundRectangle2D.Float(ML, y, 3.4f, boxH, 2, 2));
        float ty = y + 8;
        for (String t : tl) {
            drawLine(t, bodyBold, INK, ty + fm(g, bodyBold).getAscent(), isRtl(t), PW - MR - 10, ML + 10);
            ty += lh;
        }
        for (String ln : lines) {
            drawLine(ln, body, INK, ty + fm(g, body).getAscent(), isRtl(ln), PW - MR - 10, ML + 10);
            ty += lh;
        }
        y += boxH + 9;
    }

    void cover(String title, String sub, String badge, String[] metas) {
        newPage();
        float cx = PW / 2f;
        float top = 120;
        // mark
        float ms = 74;
        g.setColor(ACCENT);
        g.fill(new RoundRectangle2D.Float(cx - ms / 2, top, ms, ms, 18, 18));
        g.setColor(Color.WHITE);
        g.setFont(new Font("DejaVu Sans", Font.BOLD, 40));
        float tw = fm(g, g.getFont()).stringWidth("T");
        g.drawString("T", cx - tw / 2, top + ms / 2 + 14);

        g.setColor(INK);
        g.setFont(coverTitle);
        float y1 = top + ms + 56;
        float w1 = fm(g, coverTitle).stringWidth(title);
        g.drawString(title, cx - w1 / 2, y1);

        g.setColor(MUTED);
        g.setFont(coverSub);
        float w2 = fm(g, coverSub).stringWidth(sub);
        g.drawString(sub, cx - w2 / 2, y1 + 34);

        g.setColor(ACCENT);
        g.fill(new RoundRectangle2D.Float(cx - 40, y1 + 56, 80, 3.4f, 2, 2));

        if (!badge.isEmpty()) {
            g.setFont(bodyBold);
            float bw = fm(g, bodyBold).stringWidth(badge) + 24;
            float by = y1 + 82;
            g.setColor(ACCENT);
            g.setStroke(new BasicStroke(1.3f));
            g.draw(new RoundRectangle2D.Float(cx - bw / 2, by, bw, 22, 11, 11));
            g.drawString(badge, cx - fm(g, bodyBold).stringWidth(badge) / 2, by + 15);
        }

        g.setFont(body);
        g.setColor(MUTED);
        float my = y1 + 150;
        for (String m : metas) {
            if (m == null || m.trim().isEmpty()) continue;
            float mw = fm(g, body).stringWidth(m);
            g.drawString(m, cx - mw / 2, my);
            my += 22;
        }
        newPage();
    }

    void toc(String[] items) {
        ensure(30);
        g.setFont(h1f);
        g.setColor(INK);
        g.drawString("المحتويات", PW - MR - fm(g, h1f).stringWidth("المحتويات"), y + fm(g, h1f).getAscent());
        y += lineH(h1f, 1.6f);
        g.setColor(ACCENT);
        g.setStroke(new BasicStroke(2.2f));
        g.draw(new Line2D.Float(ML, y + 2, PW - MR, y + 2));
        y += 20;

        for (String item : items) {
            List<String> lines = wrap(item, body, CW - 6);
            float lh = lineH(body, 1.75f);
            ensure(lh);
            // accent number
            String num = "";
            String rest = item;
            int sp = item.indexOf("  ");
            if (sp > 0 && sp <= 3) { num = item.substring(0, sp); rest = item.substring(sp + 2); }
            g.setFont(body);
            g.setColor(ACCENT);
            float nw = num.isEmpty() ? 0 : fm(g, body).stringWidth(num) + 10;
            if (!num.isEmpty()) g.drawString(num, PW - MR - nw + 2, y + fm(g, body).getAscent());
            for (String ln : lines) {
                drawLine(ln, body, INK, y + fm(g, body).getAscent(), true, PW - MR - nw - 6, ML);
                y += lh;
            }
            y += 1.5f;
        }
        newPage();
    }

    void footer() {
        for (int i = 0; i < pages.size(); i++) {
            Graphics2D fg = pages.get(i).createGraphics();
            fg.setRenderingHint(RenderingHints.KEY_TEXT_ANTIALIASING, RenderingHints.VALUE_TEXT_ANTIALIAS_ON);
            fg.scale(SCALE, SCALE);
            fg.setFont(new Font("DejaVu Sans", Font.PLAIN, 8));
            fg.setColor(MUTED);
            String right = "TuRbOoO AI — دليل الاستخدام والوصف التقني";
            fg.drawString(right, PW - MR - fg.getFontMetrics().stringWidth(right), PH - 22);
            String pn = String.valueOf(i + 1);
            fg.drawString(pn, PW / 2f - fg.getFontMetrics().stringWidth(pn) / 2f, PH - 22);
            fg.dispose();
        }
    }

    // ---------- main ----------
    public static void main(String[] args) throws Exception {
        Path in = Paths.get(args.length > 0 ? args[0] : "docs/guide-blocks.txt");
        Path out = Paths.get(args.length > 1 ? args[1] : "/tmp/turboo-pdf");
        Files.createDirectories(out);

        body = new Font("DejaVu Sans", Font.PLAIN, 10);
        bodyBold = new Font("DejaVu Sans", Font.BOLD, 10);
        h1f = new Font("DejaVu Sans", Font.BOLD, 16);
        h2f = new Font("DejaVu Sans", Font.BOLD, 12);
        monof = new Font("DejaVu Sans Mono", Font.PLAIN, 8);
        coverTitle = new Font("DejaVu Sans", Font.BOLD, 34);
        coverSub = new Font("DejaVu Sans", Font.PLAIN, 14);

        PdfGuide r = new PdfGuide();

        List<String> lines = Files.readAllLines(in, StandardCharsets.UTF_8);
        for (int i = 0; i < lines.size(); i++) {
            String rec = lines.get(i);
            if (rec.isEmpty()) continue;
            int bar = rec.indexOf('|');
            String kind = bar < 0 ? rec : rec.substring(0, bar);
            String rest = bar < 0 ? "" : rec.substring(bar + 1);
            switch (kind) {
                case "COVER": {
                    String[] p = rest.split("\\|", 4);
                    r.cover(p[0], p.length > 1 ? p[1] : "", p.length > 2 ? p[2] : "",
                            p.length > 3 ? p[3].split(";", -1) : new String[0]);
                    break;
                }
                case "TOC":
                    r.toc(rest.split(";;", -1));
                    break;
                case "PAGEBREAK":
                    r.forceBreak();
                    break;
                case "H1":
                    r.h1(rest);
                    break;
                case "H2":
                    r.h2(rest);
                    break;
                case "P":
                    r.para(rest);
                    break;
                case "B":
                    r.bullet(rest, "\u2022");
                    break;
                case "N":
                    r.bullet(rest, "");
                    break;
                case "CALLOUT": {
                    String[] p = rest.split("\\|", 3);
                    r.callout(p[0], p.length > 1 ? p[1] : "", p.length > 2 ? p[2] : "");
                    break;
                }
                case "CODE": {
                    List<String> block = new ArrayList<>();
                    while (i < lines.size() && lines.get(i).startsWith("CODE|")) {
                        block.add(lines.get(i).substring(5));
                        i++;
                    }
                    i--;
                    r.code(block);
                    break;
                }
                case "TABLE":
                    r.table(rest.split("\\|\\|", -1));
                    break;
                case "FOOT":
                    r.para(rest);
                    break;
                default:
                    break;
            }
        }

        r.footer();

        // write JPEGs
        ImageWriter writer = ImageIO.getImageWritersByFormatName("jpg").next();
        ImageWriteParam param = writer.getDefaultWriteParam();
        param.setCompressionMode(ImageWriteParam.MODE_EXPLICIT);
        param.setCompressionQuality(0.92f);
        for (int i = 0; i < r.pages.size(); i++) {
            File f = out.resolve(String.format("page-%03d.jpg", i + 1)).toFile();
            try (FileImageOutputStream os = new FileImageOutputStream(f)) {
                writer.setOutput(os);
                writer.write(null, new IIOImage(r.pages.get(i), null, null), param);
            }
        }
        writer.dispose();
        System.out.println("pages=" + r.pages.size() + " -> " + out);
    }
}
