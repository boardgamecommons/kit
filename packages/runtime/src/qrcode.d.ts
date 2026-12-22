// The slice of the qrcode API the runtime uses, for tsc only (no @types/qrcode dependency).
declare module 'qrcode' {
  export interface QRCodeToStringOptions {
    type?: 'utf8' | 'svg' | 'terminal';
    margin?: number;
  }
  export function toString(text: string, options?: QRCodeToStringOptions): Promise<string>;
  const QRCode: {
    toString: typeof toString;
  };
  export default QRCode;
}
