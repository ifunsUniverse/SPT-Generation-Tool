using System;
using System.IO;
using System.IO.Compression;
using System.Threading;

namespace SptGeneration.RaidViewer
{
    // Cache generation emits non-interlaced 8-bit RGBA PNGs. Decode those off-thread;
    // Unity remains the fallback for any other encoding and owns all GPU operations.
    static class RaidCachePng
    {
        public sealed class Image { public int width, height; public byte[] rgba; }
        static int Be(byte[] bytes, int at) =>
            (bytes[at] << 24) | (bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3];
        static int Paeth(int a, int b, int c)
        {
            int p = a + b - c, pa = Math.Abs(p - a), pb = Math.Abs(p - b), pc = Math.Abs(p - c);
            return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
        }
        public static Image TryDecode(string path, int maxEdge, CancellationToken cancel)
        {
            try
            {
                using (var file = File.OpenRead(path))
                {
                    if (file.Length < 45 || file.Length > 32 * 1024 * 1024) return null;
                    var header = new byte[29];
                    if (file.Read(header, 0, header.Length) != header.Length || Be(header, 0) != unchecked((int)0x89504E47) ||
                        Be(header, 4) != 0x0D0A1A0A || Be(header, 8) != 13 || Be(header, 12) != 0x49484452 ||
                        header[24] != 8 || header[25] != 6 || header[26] != 0 || header[27] != 0 || header[28] != 0) return null;
                    var w = Be(header, 16); var h = Be(header, 20);
                    if (w < 1 || h < 1 || w > maxEdge || h > maxEdge) return null;
                    file.Position = 33;
                    using (var zlib = new MemoryStream((int)file.Length))
                    {
                        var chunk = new byte[8]; var scratch = new byte[64 * 1024]; bool ended = false;
                        while (file.Position <= file.Length - 12)
                        {
                            cancel.ThrowIfCancellationRequested();
                            if (file.Read(chunk, 0, 8) != 8) return null;
                            var size = Be(chunk, 0); var tag = Be(chunk, 4);
                            if (size < 0 || size > file.Length - file.Position - 4) return null;
                            // Leave profiles, transparency extensions and uncommon encodings to Unity.
                            if (tag == 0x69434350 || tag == 0x67414D41 || tag == 0x6348524D) return null;
                            if (tag == 0x49454E44) { ended = size == 0; break; }
                            if (tag == 0x49444154)
                            {
                                while (size > 0)
                                {
                                    var read = file.Read(scratch, 0, Math.Min(size, scratch.Length));
                                    if (read <= 0) return null;
                                    zlib.Write(scratch, 0, read); size -= read;
                                }
                            }
                            else file.Position += size;
                            file.Position += 4;
                        }
                        if (!ended || zlib.Length < 7) return null;
                        zlib.Position = 0;
                        int flags = zlib.ReadByte(), options = zlib.ReadByte();
                        if ((flags & 15) != 8 || (options & 32) != 0 || ((flags << 8) | options) % 31 != 0) return null;
                        using (var stream = new DeflateStream(zlib, CompressionMode.Decompress))
                        {
                            int rowWidth = w * 4;
                            var rgba = new byte[rowWidth * h];
                            for (var y = 0; y < h; y++)
                            {
                                cancel.ThrowIfCancellationRequested();
                                int filter = stream.ReadByte();
                                if (filter < 0 || filter > 4) return null;
                                // Unity raw textures start at the bottom; PNG scanlines start at the top.
                                int row = (h - 1 - y) * rowWidth, read = 0, previous = row + rowWidth;
                                while (read < rowWidth)
                                {
                                    int n = stream.Read(rgba, row + read, rowWidth - read);
                                    if (n == 0) return null;
                                    read += n;
                                }
                                if (filter == 1)
                                    for (int i = 4; i < rowWidth; i++) unchecked { rgba[row + i] += rgba[row + i - 4]; }
                                else if (filter == 2 && y != 0)
                                    for (int i = 0; i < rowWidth; i++) unchecked { rgba[row + i] += rgba[previous + i]; }
                                else if (filter == 3 || filter == 4)
                                {
                                    for (int i = 0; i < rowWidth; i++)
                                    {
                                        int left = i < 4 ? 0 : rgba[row + i - 4];
                                        int up = y == 0 ? 0 : rgba[previous + i];
                                        int corner = i < 4 || y == 0 ? 0 : rgba[previous + i - 4];
                                        unchecked { rgba[row + i] += (byte)(filter == 3 ? (left + up) >> 1 : Paeth(left, up, corner)); }
                                    }
                                }
                            }
                            if (stream.ReadByte() != -1) return null;
                            return new Image { width = w, height = h, rgba = rgba };
                        }
                    }
                }
            }
            catch (IOException) { return null; }
            catch (InvalidDataException) { return null; }
        }
    }
}
