const DEFAULT_HEADERS = {
  "user-agent": "snarkwire-agent/1.0",
  "accept-language": "en-US,en;q=0.9"
};

export class HttpError extends Error {
  status: number;
  url: string;

  constructor(message: string, status: number, url: string) {
    super(message);
    this.name = "HttpError";
    this.status = status;
    this.url = url;
  }
}

export async function fetchText(url: string): Promise<string> {
  const response = await fetch(url, {
    headers: DEFAULT_HEADERS,
    signal: AbortSignal.timeout(20_000)
  });

  if (!response.ok) {
    throw new HttpError(
      `Failed to fetch ${url}: ${response.status} ${response.statusText}`,
      response.status,
      url
    );
  }

  return response.text();
}

export async function fetchJson<T>(url: string): Promise<T> {
  const response = await fetch(url, {
    headers: {
      ...DEFAULT_HEADERS,
      accept: "application/json"
    },
    signal: AbortSignal.timeout(20_000)
  });

  if (!response.ok) {
    throw new HttpError(
      `Failed to fetch JSON ${url}: ${response.status} ${response.statusText}`,
      response.status,
      url
    );
  }

  return response.json() as Promise<T>;
}

export async function fetchBinary(url: string): Promise<{ buffer: Buffer; mimeType: string }> {
  const response = await fetch(url, {
    headers: DEFAULT_HEADERS,
    signal: AbortSignal.timeout(20_000)
  });

  if (!response.ok) {
    throw new HttpError(
      `Failed to download ${url}: ${response.status} ${response.statusText}`,
      response.status,
      url
    );
  }

  const rawMimeType = response.headers.get("content-type") || "image/jpeg";
  const mimeType = rawMimeType.split(";")[0].trim().toLowerCase();
  if (!mimeType.startsWith("image/")) {
    throw new Error(`Expected image content from ${url}, got ${rawMimeType}`);
  }
  const arrayBuffer = await response.arrayBuffer();

  return {
    buffer: Buffer.from(arrayBuffer),
    mimeType
  };
}
