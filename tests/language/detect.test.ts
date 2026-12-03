import { describe, expect, it } from 'vitest';
import {
  detectDocumentLanguage,
  mapFrancCode,
  stripMarkdownForDetection,
} from '../../src/language/detect';

const SAMPLES: Record<string, string> = {
  en: 'The quick brown fox jumps over the lazy dog. This is a simple English sentence used for testing language detection.',
  zh: '这是一个用于测试语言检测的中文段落。我们希望它能够正确识别出这是中文文本，并且不会被其他语言的词汇干扰。中文段落通常包含很多汉字，这些汉字可以帮助语言检测工具做出正确的判断。',
  ja: 'これは言語検出をテストするための日本語の段落です。正しく日本語として認識されることを願っています。日本語の文章には仮名と漢字が混在していますが、言語検出ツールはそれらを正しく処理できるはずです。',
  ko: '이것은 언어 감지를 테스트하기 위한 한국어 문단입니다. 올바르게 한국어로 인식되기를 바랍니다. 한국어 문장은 한글로 작성되어 있으며 언어 감지 도구가 이를 올바르게 식별할 수 있어야 합니다.',
  fr: "Ceci est un paragraphe en français pour tester la détection de la langue. Nous espérons qu'il sera correctement identifié. Les phrases françaises contiennent des accents et des mots courants qui aident la détection.",
  de: 'Dies ist ein deutscher Absatz zum Testen der Spracherkennung. Wir hoffen, dass er richtig erkannt wird. Deutsche Sätze enthalten häufig zusammengesetzte Wörter und Umlaute.',
  es: 'Este es un párrafo en español para probar la detección de idioma. Esperamos que se identifique correctamente. Las oraciones en español tienen acentos y palabras comunes que ayudan a la detección.',
  ru: 'Это абзац на русском языке для проверки определения языка. Мы надеемся, что он будет правильно распознан. Русские предложения содержат много окончаний и часто используемых слов.',
  ar: 'هذه فقرة باللغة العربية لاختبار الكشف عن اللغة. نأمل أن يتم التعرف عليها بشكل صحيح. الجمل العربية تحتوي على حروف وكلمات شائعة تساعد في اكتشاف اللغة.',
};

describe('language detection', () => {
  it.each(Object.entries(SAMPLES))('detects %s', (expected, text) => {
    expect(detectDocumentLanguage(text).code).toBe(expected);
  });

  it('is confident for a long document', () => {
    const text = `${SAMPLES.en} ${SAMPLES.en}`;
    expect(detectDocumentLanguage(text)).toEqual({ code: 'en', confident: true });
  });

  it('asks for confirmation for very short documents', () => {
    expect(detectDocumentLanguage('Hello world')).toEqual({ code: null, confident: false });
  });

  it('ignores fenced code blocks', () => {
    const markdown = [
      '```js',
      "const greeting = 'hello';",
      'console.log(greeting);',
      '```',
      '',
      SAMPLES.zh,
    ].join('\n');
    expect(detectDocumentLanguage(markdown).code).toBe('zh');
  });

  it('strips links and URLs from the sample', () => {
    const stripped = stripMarkdownForDetection('# Title\n\n[link](https://example.com)');
    expect(stripped).toContain('link');
    expect(stripped).not.toContain('https://');
  });

  it('detects the language of a Markdown document with headings', () => {
    expect(detectDocumentLanguage(`# Heading\n\n${SAMPLES.en}\n`).code).toBe('en');
  });

  it('maps franc codes to BCP-47 tags', () => {
    expect(mapFrancCode('cmn')).toBe('zh');
    expect(mapFrancCode('jpn')).toBe('ja');
    expect(mapFrancCode('eng')).toBe('en');
    expect(mapFrancCode('und')).toBe('');
  });
});
