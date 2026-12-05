import http from 'node:http';
import { Socket } from 'node:net';
import { PassThrough } from 'node:stream';
import { createApiApp } from '../../server/app.ts';

const app = createApiApp();

interface NetlifyEvent {
  httpMethod?: string;
  path?: string;
  rawUrl?: string;
  rawQuery?: string;
  queryStringParameters?: Record<string, string | undefined>;
  multiValueQueryStringParameters?: Record<string, string[] | undefined>;
  headers?: Record<string, string | undefined>;
  multiValueHeaders?: Record<string, string[] | undefined>;
  body?: string | null;
  isBase64Encoded?: boolean;
}

interface NetlifyResult {
  statusCode: number;
  headers: Record<string, string>;
  multiValueHeaders?: Record<string, string[]>;
  body: string;
  isBase64Encoded?: boolean;
}

function buildNormalizedApiUrl(event: NetlifyEvent): string {
  let pathname = event.path || '/api/health';
  if (pathname.startsWith('/.netlify/functions/api')) {
    const rest = pathname.slice('/.netlify/functions/api'.length);
    pathname = rest.startsWith('/api') ? rest : `/api${rest.startsWith('/') ? rest : `/${rest}`}`;
  } else if (!pathname.startsWith('/api')) {
    pathname = `/api${pathname.startsWith('/') ? pathname : `/${pathname}`}`;
  }
  pathname = pathname.replace(/\/+$/, '') || '/api';

  if (event.rawQuery && event.rawQuery.length > 0) {
    return `${pathname}?${event.rawQuery}`;
  }
  const params = new URLSearchParams();
  if (event.multiValueQueryStringParameters) {
    for (const [k, vals] of Object.entries(event.multiValueQueryStringParameters)) {
      if (Array.isArray(vals)) {
        for (const v of vals) params.append(k, v);
      }
    }
  } else if (event.queryStringParameters) {
    for (const [k, v] of Object.entries(event.queryStringParameters)) {
      if (typeof v === 'string') params.set(k, v);
    }
  }
  const qs = params.toString();
  return qs ? `${pathname}?${qs}` : pathname;
}

export const handler = async (event: NetlifyEvent): Promise<NetlifyResult> => {
  return new Promise((resolve, reject) => {
    const method = (event.httpMethod || 'GET').toUpperCase();
    const url = buildNormalizedApiUrl(event);
    const bodyBuf = event.body
      ? Buffer.from(event.body, event.isBase64Encoded ? 'base64' : 'utf8')
      : Buffer.alloc(0);

    const stream = new PassThrough();
    const socket = new Socket();
    const req = new http.IncomingMessage(socket);
    req.method = method;
    req.url = url;
    req.headers = {};
    if (event.headers) {
      for (const [k, v] of Object.entries(event.headers)) {
        if (typeof v === 'string') {
          req.headers[k.toLowerCase()] = v;
        }
      }
    }
    if (bodyBuf.length > 0 && !req.headers['content-length']) {
      req.headers['content-length'] = String(bodyBuf.length);
    }

    // Feed request body asynchronously into IncomingMessage
    req.push = stream.push.bind(req);
    process.nextTick(() => {
      if (bodyBuf.length > 0) {
        IncomingPush(req, bodyBuf);
      }
      IncomingPush(req, null);
    });

    const res = new http.ServerResponse(req);
    const chunks: Buffer[] = [];
    const customHeaders: Record<string, string> = {};
    const multiHeaders: Record<string, string[]> = {};

    const origSetHeader = res.setHeader.bind(res);
    res.setHeader = (name: string, value: number | string | readonly string[]) => {
      const lower = name.toLowerCase();
      if (Array.isArray(value)) {
        multiHeaders[lower] = value.map(String);
        customHeaders[lower] = value.map(String).join(', ');
      } else {
        customHeaders[lower] = String(value);
      }
      return origSetHeader(name, value);
    };

    (res as any).write = (chunk: any, encoding?: any, cb?: any) => {
      if (chunk) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), (typeof encoding === 'string' ? encoding : 'utf8') as BufferEncoding));
      }
      if (typeof encoding === 'function') encoding();
      else if (typeof cb === 'function') cb();
      return true;
    };

    const origEnd = res.end.bind(res);
    (res as any).end = (chunk?: any, encoding?: any, cb?: any) => {
      if (chunk && typeof chunk !== 'function') {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), (typeof encoding === 'string' ? encoding : 'utf8') as BufferEncoding));
      }
      const rawHeaders = res.getHeaders();
      for (const [k, v] of Object.entries(rawHeaders)) {
        if (v === undefined) continue;
        const lower = k.toLowerCase();
        if (Array.isArray(v)) {
          multiHeaders[lower] = v.map(String);
          customHeaders[lower] = v.map(String).join(', ');
        } else {
          customHeaders[lower] = String(v);
        }
      }
      const finalBody = Buffer.concat(chunks).toString('utf8');
      resolve({
        statusCode: res.statusCode || 200,
        headers: customHeaders,
        ...(Object.keys(multiHeaders).length > 0 ? { multiValueHeaders: multiHeaders } : {}),
        body: finalBody,
        isBase64Encoded: false
      });
      if (typeof chunk === 'function') chunk();
      else if (typeof encoding === 'function') encoding();
      else if (typeof cb === 'function') cb();
      try {
        socket.destroy();
      } catch {
        // ignore
      }
      return origEnd();
    };

    try {
      app(req as any, res as any);
    } catch (err) {
      reject(err);
    }
  });
};

function IncomingPush(req: http.IncomingMessage, data: Buffer | null) {
  http.IncomingMessage.prototype.push.call(req, data);
}
