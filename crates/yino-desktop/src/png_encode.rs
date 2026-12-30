//! 纯安全 Rust RGBA -> PNG 编码器。
//!
//! 复用工作区已引入的 `flate2`，零新增依赖、零 `unsafe_code`，
//! 供剪贴板图片暂存与区域截屏问图共用。

use std::io::Write;

use flate2::Compression;
use flate2::write::ZlibEncoder;

/// PNG 文件头魔数。
const PNG_SIGNATURE: [u8; 8] = [0x89, b'P', b'N', b'G', b'\r', b'\n', 0x1a, b'\n'];

/// 将紧排的 RGBA 像素字节编码为标准 8-bit 真彩色透明 PNG。
///
/// # Errors
///
/// 尺寸为零或字节长度与 `width * height * 4` 不匹配时返回中文错误。
pub fn encode_rgba_png(width: u32, height: u32, rgba: &[u8]) -> Result<Vec<u8>, String> {
    if width == 0 || height == 0 {
        return Err("图片尺寸无效（宽或高为 0）".to_owned());
    }
    let row_bytes = (width as usize)
        .checked_mul(4)
        .ok_or_else(|| "图片宽度超出范围".to_owned())?;
    let expected_len = row_bytes
        .checked_mul(height as usize)
        .ok_or_else(|| "图片像素体积超出范围".to_owned())?;
    if rgba.len() != expected_len {
        return Err(format!(
            "RGBA 字节长度不匹配：预期 {expected_len}，实际 {}",
            rgba.len()
        ));
    }

    // 逐行流式 Sub 滤波（filter=1）写入 zlib：不分配整张图片的中间缓冲，
    // 显著降低 4K 截图的内存峰值与 PNG 体积。
    let mut encoder = ZlibEncoder::new(Vec::new(), Compression::fast());
    let mut row_buf = vec![0u8; row_bytes + 1];
    row_buf[0] = 1; // filter = Sub
    for row in rgba.chunks_exact(row_bytes) {
        for i in 0..row_bytes {
            let left = if i >= 4 { row[i - 4] } else { 0 };
            row_buf[i + 1] = row[i].wrapping_sub(left);
        }
        encoder
            .write_all(&row_buf)
            .map_err(|err| format!("PNG 压缩失败：{err}"))?;
    }
    let idat = encoder
        .finish()
        .map_err(|err| format!("PNG 压缩收尾失败：{err}"))?;

    let mut png = Vec::with_capacity(PNG_SIGNATURE.len() + 13 + 12 + idat.len() + 12 + 12);
    png.extend_from_slice(&PNG_SIGNATURE);

    let mut ihdr = [0u8; 13];
    ihdr[0..4].copy_from_slice(&width.to_be_bytes());
    ihdr[4..8].copy_from_slice(&height.to_be_bytes());
    ihdr[8] = 8; // bit depth
    ihdr[9] = 6; // color type: RGBA
    ihdr[10] = 0; // compression
    ihdr[11] = 0; // filter
    ihdr[12] = 0; // interlace
    write_chunk(&mut png, b"IHDR", &ihdr);
    write_chunk(&mut png, b"IDAT", &idat);
    write_chunk(&mut png, b"IEND", &[]);
    Ok(png)
}

fn write_chunk(out: &mut Vec<u8>, chunk_type: &[u8; 4], data: &[u8]) {
    let len = u32::try_from(data.len()).unwrap_or(u32::MAX);
    out.extend_from_slice(&len.to_be_bytes());
    out.extend_from_slice(chunk_type);
    out.extend_from_slice(data);
    let mut crc = crc32_update(0xffff_ffff, chunk_type);
    crc = crc32_update(crc, data) ^ 0xffff_ffff;
    out.extend_from_slice(&crc.to_be_bytes());
}

fn crc32_update(mut crc: u32, bytes: &[u8]) -> u32 {
    for &byte in bytes {
        crc ^= u32::from(byte);
        for _ in 0..8 {
            let mask = (crc & 1).wrapping_neg();
            crc = (crc >> 1) ^ (0xedb8_8320 & mask);
        }
    }
    crc
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn encodes_valid_png_signature_and_chunks() {
        let rgba = [
            255u8, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 255, 255, 255, 255,
        ];
        let png = encode_rgba_png(2, 2, &rgba).expect("应成功编码 2x2 PNG");
        assert_eq!(&png[0..8], &PNG_SIGNATURE);
        assert_eq!(&png[12..16], b"IHDR");
        assert_eq!(u32::from_be_bytes([png[16], png[17], png[18], png[19]]), 2);
        assert_eq!(u32::from_be_bytes([png[20], png[21], png[22], png[23]]), 2);
        assert_eq!(&png[png.len() - 8..png.len() - 4], b"IEND");
    }

    #[test]
    fn rejects_zero_dimension_or_mismatched_buffer() {
        assert!(encode_rgba_png(0, 1, &[]).is_err());
        assert!(encode_rgba_png(2, 2, &[0u8; 4]).is_err());
    }
}
