# Kaynak logodan (installer\assets\kaynak\meb-logo.jpg) uygulamanın tüm görsel dosyalarını üretir:
#   installer\assets\logo.png, logo.ico, wizard-buyuk-*.bmp, wizard-kucuk-*.bmp
#   frontend\public\logo.png, frontend\public\favicon.ico
# Logo yeniden tasarlanmaz: renkler, yazılar ve oran korunur. Dairesel logonun dışı saydam yapılır,
# dairenin içi beyaz zeminle (orijinal görünüm) kalır.
param(
  [string]$Kaynak = (Join-Path $PSScriptRoot '..\assets\kaynak\meb-logo.jpg')
)
$ErrorActionPreference = 'Stop'
$kok = Resolve-Path (Join-Path $PSScriptRoot '..\..')
$assets = Join-Path $kok 'installer\assets'
$public = Join-Path $kok 'frontend\public'

Add-Type -ReferencedAssemblies System.Drawing -TypeDefinition @'
using System;
using System.IO;
using System.Drawing;
using System.Drawing.Imaging;
using System.Drawing.Drawing2D;
using System.Drawing.Text;
using System.Runtime.InteropServices;
using System.Collections.Generic;

public static class LogoUretici
{
    // Kırmızı logo piksellerinin sınırlarını bulur ve logoyu daire şeklinde, dışı saydam olarak keser.
    public static Bitmap DaireselKes(string kaynak)
    {
        using (var src0 = new Bitmap(kaynak))
        using (var src = src0.Clone(new Rectangle(0, 0, src0.Width, src0.Height), PixelFormat.Format32bppArgb))
        {
            int w = src.Width, h = src.Height;
            var data = src.LockBits(new Rectangle(0, 0, w, h), ImageLockMode.ReadOnly, PixelFormat.Format32bppArgb);
            byte[] px = new byte[data.Stride * h];
            Marshal.Copy(data.Scan0, px, 0, px.Length);
            int stride = data.Stride;
            src.UnlockBits(data);

            int minX = w, minY = h, maxX = -1, maxY = -1;
            for (int y = 0; y < h; y++)
                for (int x = 0; x < w; x++)
                {
                    int i = y * stride + x * 4;
                    int b = px[i], g = px[i + 1], r = px[i + 2];
                    if (r > 140 && r - g > 80 && r - b > 80)
                    {
                        if (x < minX) minX = x; if (x > maxX) maxX = x;
                        if (y < minY) minY = y; if (y > maxY) maxY = y;
                    }
                }
            if (maxX < 0) throw new Exception("Logoda kırmızı alan bulunamadı.");

            double cx = (minX + maxX + 1) / 2.0, cy = (minY + maxY + 1) / 2.0;
            double R = Math.Max(maxX - minX + 1, maxY - minY + 1) / 2.0 + 2.0;
            int S = (int)Math.Ceiling(R * 2);
            double ox = cx - S / 2.0, oy = cy - S / 2.0;

            var dst = new Bitmap(S, S, PixelFormat.Format32bppArgb);
            var dd = dst.LockBits(new Rectangle(0, 0, S, S), ImageLockMode.WriteOnly, PixelFormat.Format32bppArgb);
            byte[] op = new byte[dd.Stride * S];
            for (int y = 0; y < S; y++)
                for (int x = 0; x < S; x++)
                {
                    double dx = x + 0.5 - S / 2.0, dy = y + 0.5 - S / 2.0;
                    double d = Math.Sqrt(dx * dx + dy * dy);
                    double a = Math.Max(0, Math.Min(1, R - d + 0.5));
                    int sx = (int)Math.Floor(x + ox), sy = (int)Math.Floor(y + oy);
                    byte B = 255, G = 255, Rr = 255;
                    if (sx >= 0 && sy >= 0 && sx < w && sy < h)
                    {
                        int i = sy * stride + sx * 4;
                        B = px[i]; G = px[i + 1]; Rr = px[i + 2];
                    }
                    int o = y * dd.Stride + x * 4;
                    op[o] = B; op[o + 1] = G; op[o + 2] = Rr; op[o + 3] = (byte)Math.Round(a * 255);
                }
            Marshal.Copy(op, 0, dd.Scan0, op.Length);
            dst.UnlockBits(dd);
            return dst;
        }
    }

    public static Bitmap Boyutlandir(Image src, int s)
    {
        var bmp = new Bitmap(s, s, PixelFormat.Format32bppArgb);
        using (var g = Graphics.FromImage(bmp))
        using (var ia = new ImageAttributes())
        {
            g.CompositingMode = CompositingMode.SourceCopy;
            g.CompositingQuality = CompositingQuality.HighQuality;
            g.InterpolationMode = InterpolationMode.HighQualityBicubic;
            g.PixelOffsetMode = PixelOffsetMode.HighQuality;
            g.SmoothingMode = SmoothingMode.HighQuality;
            ia.SetWrapMode(WrapMode.TileFlipXY);
            g.Clear(Color.Transparent);
            g.DrawImage(src, new Rectangle(0, 0, s, s), 0, 0, src.Width, src.Height, GraphicsUnit.Pixel, ia);
        }
        return bmp;
    }

    // 256 px PNG sıkıştırmalı, diğerleri 32 bit DIB olan çok çözünürlüklü ICO yazar.
    public static void IcoYaz(Image master, int[] boyutlar, string hedef)
    {
        var parcalar = new List<byte[]>();
        foreach (int s in boyutlar)
        {
            using (var b = Boyutlandir(master, s))
            {
                if (s >= 256)
                {
                    using (var ms = new MemoryStream()) { b.Save(ms, ImageFormat.Png); parcalar.Add(ms.ToArray()); }
                }
                else parcalar.Add(Dib(b));
            }
        }
        using (var fs = new FileStream(hedef, FileMode.Create))
        using (var bw = new BinaryWriter(fs))
        {
            bw.Write((short)0); bw.Write((short)1); bw.Write((short)boyutlar.Length);
            int ofs = 6 + 16 * boyutlar.Length;
            for (int k = 0; k < boyutlar.Length; k++)
            {
                int s = boyutlar[k];
                bw.Write((byte)(s >= 256 ? 0 : s)); bw.Write((byte)(s >= 256 ? 0 : s));
                bw.Write((byte)0); bw.Write((byte)0);
                bw.Write((short)1); bw.Write((short)32);
                bw.Write(parcalar[k].Length); bw.Write(ofs);
                ofs += parcalar[k].Length;
            }
            foreach (var p in parcalar) bw.Write(p);
        }
    }

    static byte[] Dib(Bitmap b)
    {
        int s = b.Width;
        var d = b.LockBits(new Rectangle(0, 0, s, s), ImageLockMode.ReadOnly, PixelFormat.Format32bppArgb);
        byte[] px = new byte[d.Stride * s];
        Marshal.Copy(d.Scan0, px, 0, px.Length);
        int stride = d.Stride;
        b.UnlockBits(d);
        int maskRow = ((s + 31) / 32) * 4;
        using (var ms = new MemoryStream())
        using (var bw = new BinaryWriter(ms))
        {
            bw.Write(40); bw.Write(s); bw.Write(s * 2); bw.Write((short)1); bw.Write((short)32);
            bw.Write(0); bw.Write(s * s * 4 + maskRow * s); bw.Write(0); bw.Write(0); bw.Write(0); bw.Write(0);
            for (int y = s - 1; y >= 0; y--) bw.Write(px, y * stride, s * 4);
            for (int y = s - 1; y >= 0; y--)
            {
                byte[] row = new byte[maskRow];
                for (int x = 0; x < s; x++)
                    if (px[y * stride + x * 4 + 3] == 0) row[x / 8] |= (byte)(0x80 >> (x % 8));
                bw.Write(row);
            }
            return ms.ToArray();
        }
    }

    // Kurulum sihirbazı sol panel görseli (beyaz zemin, logo, uygulama adı)
    public static void SihirbazBuyuk(Image master, int w, int h, string hedef)
    {
        using (var bmp = new Bitmap(w, h, PixelFormat.Format24bppRgb))
        using (var g = Graphics.FromImage(bmp))
        {
            float k = w / 164f;
            g.Clear(Color.White);
            g.InterpolationMode = InterpolationMode.HighQualityBicubic;
            g.PixelOffsetMode = PixelOffsetMode.HighQuality;
            g.SmoothingMode = SmoothingMode.HighQuality;
            g.TextRenderingHint = TextRenderingHint.AntiAliasGridFit;
            int ls = (int)(116 * k);
            g.DrawImage(master, new Rectangle((w - ls) / 2, (int)(58 * k), ls, ls));
            using (var pen = new Pen(Color.FromArgb(229, 231, 235), Math.Max(1, k)))
                g.DrawLine(pen, 24 * k, 196 * k, w - 24 * k, 196 * k);
            var sf = new StringFormat { Alignment = StringAlignment.Center };
            using (var f1 = new Font("Segoe UI Semibold", 13f * k, FontStyle.Regular, GraphicsUnit.Pixel))
            using (var f2 = new Font("Segoe UI", 10.5f * k, FontStyle.Regular, GraphicsUnit.Pixel))
            using (var b1 = new SolidBrush(Color.FromArgb(17, 17, 17)))
            using (var b2 = new SolidBrush(Color.FromArgb(107, 114, 128)))
            {
                g.DrawString("Kütüphane", f1, b1, new RectangleF(0, 210 * k, w, 22 * k), sf);
                g.DrawString("Uygulaması", f1, b1, new RectangleF(0, 230 * k, w, 22 * k), sf);
                g.DrawString("Sürüm 1.7.10", f2, b2, new RectangleF(0, 260 * k, w, 18 * k), sf);
            }
            bmp.Save(hedef, ImageFormat.Bmp);
        }
    }

    // Sihirbaz sağ üst küçük görsel
    public static void SihirbazKucuk(Image master, int s, string hedef)
    {
        using (var bmp = new Bitmap(s, s, PixelFormat.Format24bppRgb))
        using (var g = Graphics.FromImage(bmp))
        {
            g.Clear(Color.White);
            g.InterpolationMode = InterpolationMode.HighQualityBicubic;
            g.PixelOffsetMode = PixelOffsetMode.HighQuality;
            g.DrawImage(master, new Rectangle(0, 0, s, s));
            bmp.Save(hedef, ImageFormat.Bmp);
        }
    }
}
'@

if (-not (Test-Path $Kaynak)) { throw "Kaynak logo bulunamadı: $Kaynak" }
$master = [LogoUretici]::DaireselKes((Resolve-Path $Kaynak))
Write-Host ("Kesilen logo: {0}x{0} px" -f $master.Width)

$png512 = [LogoUretici]::Boyutlandir($master, 512)
$png512.Save((Join-Path $assets 'logo.png'), [System.Drawing.Imaging.ImageFormat]::Png)
$png512.Save((Join-Path $public 'logo.png'), [System.Drawing.Imaging.ImageFormat]::Png)
$png512.Dispose()

$boyutlar = [int[]](16, 32, 48, 64, 128, 256)
[LogoUretici]::IcoYaz($master, $boyutlar, (Join-Path $assets 'logo.ico'))
[LogoUretici]::IcoYaz($master, $boyutlar, (Join-Path $public 'favicon.ico'))

[LogoUretici]::SihirbazBuyuk($master, 164, 314, (Join-Path $assets 'wizard-buyuk-100.bmp'))
[LogoUretici]::SihirbazBuyuk($master, 246, 471, (Join-Path $assets 'wizard-buyuk-150.bmp'))
[LogoUretici]::SihirbazBuyuk($master, 328, 628, (Join-Path $assets 'wizard-buyuk-200.bmp'))
[LogoUretici]::SihirbazKucuk($master, 55, (Join-Path $assets 'wizard-kucuk-100.bmp'))
[LogoUretici]::SihirbazKucuk($master, 83, (Join-Path $assets 'wizard-kucuk-150.bmp'))
[LogoUretici]::SihirbazKucuk($master, 110, (Join-Path $assets 'wizard-kucuk-200.bmp'))
$master.Dispose()
Write-Host 'Logo dosyaları oluşturuldu.'
