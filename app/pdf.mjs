import { fileURLToPath } from 'node:url';
import { readFile } from 'node:fs/promises';
import {
  PDFDocument,
  EncryptedPDFError,
  rgb,
  pushGraphicsState,
  popGraphicsState,
  concatTransformationMatrix as matrix,
  rectangle,
  clip,
  endPath,
  BlendMode,
  LineCapStyle,
  setLineJoin,
  LineJoinStyle,
  degrees,
  setGraphicsState,
  setLineWidth,
  setStrokingColor,
  setTextRenderingMode,
  TextRenderingMode
} from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import {
  A4, bookPageLayout,
  spreadSheets,
  FONTS,
  HEADER_FONT,
  headerStyle,
  pageLabels,
  fontName,
  markStyle,
  partStampLayout,
  alignedLineOffsets,
  hasTextBox,
  pageLayers,
  itemMatrix,
  itemCrop,
  strokePoints,
  textBoxGeometry,
  textLines,
  TEXT_BOX_BORDER
} from '../domain/geometry.mjs';

function ink(hex) {
  let value = hex.replace(/^#/, '');
  if (value.length === 3) value = [...value].map(c => c + c).join('');
  if (!/^[a-f\d]{6}$/i.test(value)) throw new Error('마킹 색상을 확인하세요.');
  const number = Number.parseInt(value, 16);
  return rgb((number >> 16) / 255, ((number >> 8) & 255) / 255, (number & 255) / 255);
}

function visibleBox(page) {
  const media = page.getMediaBox(),
    crop = page.getCropBox();
  const left = Math.max(media.x, crop.x),
    bottom = Math.max(media.y, crop.y);
  const right = Math.min(media.x + media.width, crop.x + crop.width);
  const top = Math.min(media.y + media.height, crop.y + crop.height);
  if (right <= left || top <= bottom)
    return { left: media.x, bottom: media.y, right: media.x + media.width, top: media.y + media.height };
  return { left, bottom, right, top };
}

function sourceViewport(page, box, width, height) {
  const { left, bottom, right, top } = box;
  const w = right - left,
    h = top - bottom;
  const rotation = ((page.getRotation().angle % 360) + 360) % 360;
  switch (rotation) {
    case 90:
      return [0, height / w, width / h, 0, (-bottom * width) / h, (-left * height) / w];
    case 180:
      return [-width / w, 0, 0, height / h, (right * width) / w, (-bottom * height) / h];
    case 270:
      return [0, -height / w, -width / h, 0, (top * width) / h, (right * height) / w];
    default:
      return [width / w, 0, 0, -height / h, (-left * width) / w, (top * height) / h];
  }
}

function jpegOrientation(bytes) {
  const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let i = 2; i + 4 <= bytes.length;) {
    const marker = data.getUint16(i),
      size = data.getUint16(i + 2),
      end = i + 2 + size;
    if (marker === 0xffda || marker === 0xffd9 || size < 2 || end > bytes.length) break;
    if (
      marker === 0xffe1 &&
      size >= 16 &&
      data.getUint32(i + 4) === 0x45786966 &&
      data.getUint16(i + 8) === 0
    ) {
      const tiff = i + 10,
        little = data.getUint16(tiff) === 0x4949;
      if (data.getUint16(tiff + 2, little) !== 42) return 1;
      const table = tiff + data.getUint32(tiff + 4, little);
      if (table + 2 > end) return 1;
      const count = data.getUint16(table, little);
      for (let n = 0; n < count; n++) {
        const entry = table + 2 + n * 12;
        if (entry + 12 > end) break;
        if (data.getUint16(entry, little) === 0x112) return data.getUint16(entry + 8, little);
      }
    }
    i = end;
  }
  return 1;
}

function imageOrientation(orientation, w, h) {
  const poses = [
    [1, 0, 0, 1, 0, 0],
    [-1, 0, 0, 1, w, 0],
    [-1, 0, 0, -1, w, h],
    [1, 0, 0, -1, 0, h],
    [0, 1, 1, 0, 0, 0],
    [0, 1, -1, 0, h, 0],
    [0, -1, -1, 0, h, w],
    [0, -1, 1, 0, 0, w]
  ];
  return poses[orientation - 1] ?? poses[0];
}

export async function openSourcePdf(bytes) {
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const base = fileURLToPath(new URL('../node_modules/pdfjs-dist/', import.meta.url)).replaceAll('\\', '/');
  const task = getDocument({
    data: bytes.slice(),
    isEvalSupported: false,
    cMapPacked: true,
    cMapUrl: base + 'cmaps/',
    standardFontDataUrl: base + 'standard_fonts/',
    wasmUrl: base + 'wasm/',
    iccUrl: base + 'iccs/'
  });
  try {
    return await task.promise;
  } catch (error) {
    await task.destroy();
    throw error;
  }
}

async function annotationPatches(doc, asset, index, openPdf) {
  // 같은 원본의 여러 쪽이 주석을 가져도 pdfjs 문서는 원본마다 한 번만 열고 내보내기가 끝날 때 닫는다.
  asset.source ??= openPdf(asset.bytes);
  const source = await asset.source;
  const page = await source.getPage(index + 1);
  const notes = (await page.getAnnotations()).filter(
    a => a.rect && a.subtype !== 'Popup' && (a.subtype !== 'Link' || a.hasAppearance)
  );
  if (!notes.length) return [];
  const baseView = page.getViewport({ scale: 1 });
  const scale = Math.min(
    300 / 72,
    4096 / Math.max(baseView.width, baseView.height),
    Math.sqrt(12e6 / (baseView.width * baseView.height))
  );
  const view = page.getViewport({ scale });
  const factory = source.canvasFactory;
  const pixels = factory.create(Math.ceil(view.width), Math.ceil(view.height));
  try {
    await page.render({ canvasContext: pixels.context, viewport: view }).promise;
    const result = [];
    for (const note of notes) {
      const [x1, y1] = view.convertToViewportPoint(note.rect[0], note.rect[1]);
      const [x2, y2] = view.convertToViewportPoint(note.rect[2], note.rect[3]);
      const x = Math.max(0, Math.floor(Math.min(x1, x2)) - 1),
        y = Math.max(0, Math.floor(Math.min(y1, y2)) - 1);
      const right = Math.min(pixels.canvas.width, Math.ceil(Math.max(x1, x2)) + 1);
      const bottom = Math.min(pixels.canvas.height, Math.ceil(Math.max(y1, y2)) + 1);
      if (right <= x || bottom <= y) continue;
      const w = right - x,
        h = bottom - y,
        tile = factory.create(w, h);
      try {
        tile.context.drawImage(pixels.canvas, x, y, w, h, 0, 0, w, h);
        result.push({
          image: await doc.embedPng(tile.canvas.toBuffer('image/png')),
          x: x / scale,
          y: y / scale,
          w: w / scale,
          h: h / scale
        });
      } finally {
        factory.destroy(tile);
      }
    }
    return result;
  } finally {
    factory.destroy(pixels);
  }
}

async function paintScore(page, item, asset, doc, openPdf) {
  if (asset.pdf) {
    const index = item.sourcePage;
    const source = asset.pdf.getPages()[index];
    if (!source) throw new Error('PDF에서 선택한 페이지를 찾을 수 없습니다.');
    page.drawRectangle({
      x: 0,
      y: 0,
      width: item.nativeWidth,
      height: item.nativeHeight,
      color: rgb(1, 1, 1)
    });
    if (!asset.pages.has(index)) {
      const box = visibleBox(source);
      const form = source.node.Contents() ? await doc.embedPage(source, box, [1, 0, 0, 1, 0, 0]) : null;
      // 페이지 외형 스트림에 들어 있지 않은 주석은 배경과 합성한 작은 영역만 덧씌운다.
      const patches = source.node.Annots()?.size() ? await annotationPatches(doc, asset, index, openPdf) : [];
      asset.pages.set(index, { box, form, patches });
    }
    const { box, form, patches } = asset.pages.get(index);
    if (form) {
      page.pushOperators(
        pushGraphicsState(),
        matrix(...sourceViewport(source, box, item.nativeWidth, item.nativeHeight))
      );
      page.drawPage(form);
      page.pushOperators(popGraphicsState());
    }
    for (const patch of patches) {
      page.pushOperators(pushGraphicsState(), matrix(1, 0, 0, -1, patch.x, patch.y + patch.h));
      page.drawImage(patch.image, { width: patch.w, height: patch.h });
      page.pushOperators(popGraphicsState());
    }
  } else {
    const { image, orientation } = asset;
    page.pushOperators(
      matrix(...imageOrientation(orientation, image.width, image.height)),
      matrix(1, 0, 0, -1, 0, image.height)
    );
    page.drawImage(image, { x: 0, y: 0, width: image.width, height: image.height });
  }
}

// 나눔 글꼴 세 종류 모두 그리스 대문자 Δ(U+0394)는 없고 증분 기호 ∆(U+2206)는 있어 코드 표기용으로 대체한다.
const GLYPH_SUBSTITUTES = { 'Δ': '∆' };

async function paintMark(page, item, getFont, fit) {
  const { color, opacity, size } = markStyle(item);
  const pigment = ink(color);
  if (item.kind === 'mask') {
    page.drawRectangle({ x: item.x, y: item.y, width: item.w, height: item.h, color: pigment, opacity });
    return;
  }
  if (item.kind === 'text' || item.kind === 'part') {
    const font = await getFont(item.kind === 'part' ? HEADER_FONT : fontName(item));
    const text = fit(font, String(item.text ?? ''), true);
    let x = item.x, baseline = item.y + size, textColor = pigment;
    if (item.kind === 'part') {
      const stamp = partStampLayout(item, font.widthOfTextAtSize(text, size));
      if (stamp.fill || stamp.stroke) page.drawRectangle({
        x: stamp.x, y: stamp.y, width: stamp.width, height: stamp.height,
        color: stamp.fill && pigment, borderColor: stamp.stroke && pigment, borderWidth: stamp.strokeWidth,
        opacity, borderOpacity: opacity
      });
      x = stamp.textX;
      baseline = stamp.baseline;
      textColor = ink(stamp.textColor);
    }
    // 굵은 글꼴 파일은 나눔고딕에만 있고, 나눔명조 굵게는 외곽선을 더해 합성한다.
    const boldFont = item.kind === 'text' && fontName(item) === '나눔고딕' ? await getFont(HEADER_FONT) : undefined;
    const faceOf = piece => (piece.bold && boldFont) || font;
    const pieceWidth = piece => faceOf(piece).widthOfTextAtSize(piece.text, size);
    // width가 있는 텍스트는 화면과 같은 규칙으로 상자 너비 안에서 줄바꿈한다.
    const lines = textLines(item.kind === 'text' ? { ...item, text } : { text }, pieceWidth);
    const widths = lines.map(({ pieces }) => pieces.reduce((sum, piece) => sum + pieceWidth(piece), 0));
    const offsets = alignedLineOffsets(item.align, widths, item.width);
    // 글자 블록은 세로 정렬 오프셋만큼 내려 그린다. 화면·경계 계산과 같은 기하를 쓴다.
    const { box, textOffset } = item.kind === 'text' ? textBoxGeometry({ ...item, size }, widths) : {};
    if (textOffset) baseline += textOffset;
    if (item.kind === 'text' && hasTextBox(item)) {
      page.drawRectangle({
        x: box.x, y: box.y, width: box.width, height: box.height,
        color: item.boxFill && ink(item.boxFill), borderColor: item.boxStroke && ink(item.boxStroke),
        borderWidth: item.boxStroke ? TEXT_BOX_BORDER : 0, opacity, borderOpacity: opacity
      });
    }
    page.pushOperators(matrix(1, 0, 0, -1, x, baseline));
    // 줄마다 정렬 오프셋을 주려고 한 줄씩, 서식이 다른 조각은 차례로 그린다. 줄 간격은 화면과 같은 1.25배다.
    let outline;
    lines.forEach(({ pieces }, index) => {
      let x = offsets[index];
      for (const piece of pieces) {
        const face = faceOf(piece);
        const synthetic = piece.bold && !boldFont;
        if (synthetic) {
          outline ??= page.node.newExtGState('GS', page.doc.context.obj({ Type: 'ExtGState', CA: opacity }));
          page.pushOperators(pushGraphicsState(), setGraphicsState(outline), setLineJoin(LineJoinStyle.Round),
            setTextRenderingMode(TextRenderingMode.FillAndOutline), setLineWidth(size * 0.03), setStrokingColor(textColor));
        }
        page.drawText(piece.text, {
          x, y: -index * size * 1.25, font: face, size, color: textColor, opacity,
          // 기울임 글꼴이 없어 가로 기울기 0.25(약 14도)로 합성한다.
          ...(piece.italic && { xSkew: degrees(Math.atan(0.25) * 180 / Math.PI) })
        });
        if (synthetic) page.pushOperators(popGraphicsState());
        x += face.widthOfTextAtSize(piece.text, size);
      }
    });
    return;
  }
  const blendMode = item.kind === 'highlight' ? BlendMode.Multiply : undefined;
  const points = strokePoints(item);
  if (points.length === 1) {
    page.drawCircle({ x: points[0][0], y: points[0][1], size: size / 2, color: pigment, opacity, blendMode });
    return;
  }
  const path = 'M ' + points.map(p => p.join(' ')).join(' L ');
  page.pushOperators(matrix(1, 0, 0, -1, 0, 0), setLineJoin(LineJoinStyle.Round));
  page.drawSvgPath(path, {
    x: 0,
    y: 0,
    borderColor: pigment,
    borderOpacity: opacity,
    borderWidth: size,
    blendMode,
    borderLineCap: LineCapStyle.Round
  });
}

export async function exportPdf(pages, getAsset, marginMm=0, {openPdf=openSourcePdf, onProgress, layout='single'}={}) {
  const {scale,x,y,height}=bookPageLayout(marginMm);
  if (!pages.length) throw new Error('내보낼 페이지가 없습니다.');
  const doc = await PDFDocument.create(),
    assets = new Map(),
    fonts = new Map(),
    faces = new Map(),
    missing = new Map();
  doc.registerFontkit(fontkit);
  async function openAsset(id) {
    if (assets.has(id)) return assets.get(id);
    const source = await getAsset(id),
      bytes = new Uint8Array(source.bytes);
    let asset;
    if (source.mime === 'application/pdf') {
      try {
        asset = { pdf: await PDFDocument.load(bytes), bytes, pages: new Map() };
      } catch (error) {
        // pdf-lib 1.17은 EncryptedPDFError의 프로토타입을 일반 Error로 반환한다.
        if (error.message === new EncryptedPDFError().message) {
          throw new Error(
            '악보집에 암호화된 PDF가 있습니다. 보호 설정이 없는 원본으로 교체한 후 다시 내보내세요.',
            { cause: error }
          );
        }
        throw error;
      }
    } else if (source.mime === 'image/png') asset = { image: await doc.embedPng(bytes), orientation: 1 };
    else if (source.mime === 'image/jpeg')
      asset = { image: await doc.embedJpg(bytes), orientation: jpegOrientation(bytes) };
    else throw new Error('지원하는 원본은 PDF, PNG, JPEG입니다.');
    assets.set(id, asset);
    return asset;
  }
  async function getFont(name) {
    if (!fonts.has(name)) {
      const bytes = await readFile(new URL('../assets/' + FONTS[name], import.meta.url));
      // 한글 복합 글리프가 부분 임베딩에서 누락되어 글꼴 전체를 문서당 한 번 보관한다.
      fonts.set(name, await doc.embedFont(bytes, { subset: false }));
      faces.set(fonts.get(name), fontkit.create(bytes));
    }
    return fonts.get(name);
  }
  // 글꼴에 없는 글자는 대체 표를 적용한 뒤에도 없을 때만 기록한다. 측정 호출은 기록하지 않아 중복되지 않는다.
  function fit(font, text, record = false) {
    const face = faces.get(font);
    let result = '';
    for (const char of text) {
      const next = GLYPH_SUBSTITUTES[char] ?? char;
      const code = next.codePointAt(0);
      if (record && !/[\r\n\t]/.test(next) && !face.hasGlyphForCodePoint(code)) {
        const key = 'U+' + code.toString(16).toUpperCase().padStart(4, '0');
        if (!missing.has(next)) missing.set(next, { char: next, code: key, pages: new Map() });
        missing.get(next).pages.set(current.index, current.entryId);
      }
      result += next;
    }
    return result;
  }
  const current = { index: 0, entryId: undefined };
  try {
    if (layout === 'spread') {
      let done = 0;
      for (const sheet of spreadSheets(pages)) {
        const page = doc.addPage([A4.height, A4.width]);
        for (const [slot, index] of sheet.entries()) {
          // 쪽 전체를 가로 장 높이에 맞춰 축소하고 칸 경계로 잘라 이웃 칸을 침범하지 않게 한다.
          page.pushOperators(
            pushGraphicsState(),
            matrix(A4.width / A4.height, 0, 0, A4.width / A4.height, slot * A4.height / 2, 0),
            rectangle(0, 0, A4.width, A4.height), clip(), endPath()
          );
          await paintPage(page, pages[index], index);
          page.pushOperators(popGraphicsState());
          onProgress?.({ done: ++done, total: pages.length });
        }
      }
    } else {
      for (const [index, scene] of pages.entries()) {
        await paintPage(doc.addPage([A4.width, A4.height]), scene, index);
        onProgress?.({ done: index + 1, total: pages.length });
      }
    }
  } finally {
    // 정리 실패가 내보내기 결과나 원래 오류를 가리지 않게 열기·닫기 거부를 모두 삼킨다.
    for (const asset of assets.values()) if (asset.source) await asset.source.then(source => source.loadingTask.destroy()).catch(() => {});
  }
  const bytes = await doc.save();
  const missingGlyphs = [...missing.values()].map(({ char, code, pages }) => ({
    char, code, pages: [...pages].map(([index, entryId]) => ({ index, entryId }))
  }));
  return { bytes, missingGlyphs };
  async function paintPage(page, scene, index) {
    current.index = index;
    current.entryId = scene.entryId ?? scene.items.find(item => item.kind === 'score' && item.entryId)?.entryId;
    page.pushOperators(matrix(scale, 0, 0, -scale, x, A4.height-y));
    if(scale!==1)page.pushOperators(rectangle(0,0,A4.width,height),clip(),endPath());
    for (const part of ['form', 'key']) {
      if (scene[part]) await getFont(headerStyle(scene, part).font);
    }
    const labels = pageLabels(scene, (text, size, name) => fonts.get(name).widthOfTextAtSize(fit(fonts.get(name), text), size), height);
    for (const { item, owner } of pageLayers(scene, labels)) {
      page.pushOperators(pushGraphicsState());
      if (owner) {
        page.pushOperators(matrix(...itemMatrix(owner, item)));
        const crop = itemCrop(owner, item);
        if (crop) page.pushOperators(rectangle(crop.x, crop.y, crop.w, crop.h), clip(), endPath());
      }
      if (item.kind === 'score') await paintScore(page, item, await openAsset(item.assetId), doc, openPdf);
      else await paintMark(page, item, getFont, fit);
      page.pushOperators(popGraphicsState());
    }
  }
}
