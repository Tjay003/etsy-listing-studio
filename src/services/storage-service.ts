import { promises as fs } from "node:fs";
import path from "node:path";
import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand,
} from "@aws-sdk/client-s3";

export interface StorageUploadParams {
  key: string;
  body: Buffer | Uint8Array;
  contentType?: string;
}

export interface StorageUploadResult {
  key: string;
  publicUrl: string;
}

export interface StorageService {
  upload(params: StorageUploadParams): Promise<StorageUploadResult>;
  download(key: string): Promise<Buffer>;
  delete(key: string): Promise<void>;
  getPublicUrl(key: string): string;
}

export class MemoryStorageService implements StorageService {
  private readonly items = new Map<string, { body: Buffer; contentType?: string }>();
  private readonly baseUrl: string;

  constructor(baseUrl = "https://mock-r2.local") {
    this.baseUrl = baseUrl.replace(/\/+$/, "");
  }

  async upload(params: StorageUploadParams): Promise<StorageUploadResult> {
    const buf = Buffer.isBuffer(params.body)
      ? params.body
      : Buffer.from(params.body);
    this.items.set(params.key, {
      body: buf,
      contentType: params.contentType,
    });
    return {
      key: params.key,
      publicUrl: this.getPublicUrl(params.key),
    };
  }

  async download(key: string): Promise<Buffer> {
    const item = this.items.get(key);
    if (!item) {
      throw new Error(`Object not found in storage: ${key}`);
    }
    return Buffer.from(item.body);
  }

  async delete(key: string): Promise<void> {
    this.items.delete(key);
  }

  getPublicUrl(key: string): string {
    const cleanKey = key.replace(/^\/+/, "");
    return `${this.baseUrl}/${cleanKey}`;
  }
}

export const LOCAL_STORAGE_ROOT = path.join(".scratch", "local-storage");

export function resolveLocalStoragePath(root: string, key: string): string {
  const cleanKey = key.replace(/\\/g, "/").replace(/^\/+/, "");
  const absRoot = path.resolve(root);
  const target = path.resolve(absRoot, cleanKey);
  if (
    !cleanKey ||
    cleanKey.split("/").includes("..") ||
    !target.startsWith(absRoot + path.sep)
  ) {
    throw new Error(`Invalid storage key: ${key}`);
  }
  return target;
}

/** Dev/local fallback: stores objects on disk and serves them via /api/storage/[...key]. */
export class LocalDiskStorageService implements StorageService {
  private readonly root: string;

  constructor(root = LOCAL_STORAGE_ROOT) {
    this.root = path.resolve(root);
  }

  async upload(params: StorageUploadParams): Promise<StorageUploadResult> {
    const file = resolveLocalStoragePath(this.root, params.key);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, params.body);
    if (params.contentType) {
      await fs.writeFile(`${file}.contenttype`, params.contentType, "utf8");
    }
    return { key: params.key, publicUrl: this.getPublicUrl(params.key) };
  }

  async download(key: string): Promise<Buffer> {
    const file = resolveLocalStoragePath(this.root, key);
    try {
      return await fs.readFile(file);
    } catch {
      throw new Error(`Object not found in storage: ${key}`);
    }
  }

  async getContentType(key: string): Promise<string | undefined> {
    const file = resolveLocalStoragePath(this.root, key);
    try {
      return (await fs.readFile(`${file}.contenttype`, "utf8")).trim();
    } catch {
      return undefined;
    }
  }

  async delete(key: string): Promise<void> {
    const file = resolveLocalStoragePath(this.root, key);
    await fs.rm(file, { force: true });
    await fs.rm(`${file}.contenttype`, { force: true });
  }

  getPublicUrl(key: string): string {
    const cleanKey = key.replace(/^\/+/, "");
    return `/api/storage/${cleanKey}`;
  }
}

export interface S3StorageConfig {
  accountId?: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucketName: string;
  endpoint?: string;
  publicBaseUrl?: string;
}

export class S3StorageService implements StorageService {
  private readonly s3: S3Client;
  private readonly bucketName: string;
  private readonly publicBaseUrl: string;

  constructor(config: S3StorageConfig) {
    const endpoint =
      config.endpoint ||
      (config.accountId
        ? `https://${config.accountId}.r2.cloudflarestorage.com`
        : undefined);

    this.s3 = new S3Client({
      region: "auto",
      endpoint,
      credentials: {
        accessKeyId: config.accessKeyId,
        secretAccessKey: config.secretAccessKey,
      },
    });

    this.bucketName = config.bucketName;
    this.publicBaseUrl = (config.publicBaseUrl || "").replace(/\/+$/, "");
  }

  async upload(params: StorageUploadParams): Promise<StorageUploadResult> {
    const buf = Buffer.isBuffer(params.body)
      ? params.body
      : Buffer.from(params.body);

    await this.s3.send(
      new PutObjectCommand({
        Bucket: this.bucketName,
        Key: params.key,
        Body: buf,
        ContentType: params.contentType,
      })
    );

    return {
      key: params.key,
      publicUrl: this.getPublicUrl(params.key),
    };
  }

  async download(key: string): Promise<Buffer> {
    const response = await this.s3.send(
      new GetObjectCommand({
        Bucket: this.bucketName,
        Key: key,
      })
    );

    if (!response.Body) {
      throw new Error(`Empty body returned for key: ${key}`);
    }

    const byteArray = await response.Body.transformToByteArray();
    return Buffer.from(byteArray);
  }

  async delete(key: string): Promise<void> {
    await this.s3.send(
      new DeleteObjectCommand({
        Bucket: this.bucketName,
        Key: key,
      })
    );
  }

  getPublicUrl(key: string): string {
    const cleanKey = key.replace(/^\/+/, "");
    if (this.publicBaseUrl) {
      return `${this.publicBaseUrl}/${cleanKey}`;
    }
    return `https://${this.bucketName}.r2.dev/${cleanKey}`;
  }
}

let activeStorageService: StorageService | null = null;

export function createStorageService(): StorageService {
  const accountId = process.env.R2_ACCOUNT_ID;
  const accessKeyId = process.env.R2_ACCESS_KEY_ID;
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY;
  const bucketName = process.env.R2_BUCKET_NAME;
  const publicBaseUrl = process.env.R2_PUBLIC_BASE_URL;

  if (accessKeyId && secretAccessKey && bucketName) {
    return new S3StorageService({
      accountId,
      accessKeyId,
      secretAccessKey,
      bucketName,
      publicBaseUrl,
    });
  }

  if (process.env.NODE_ENV === "test") {
    return new MemoryStorageService();
  }

  return new LocalDiskStorageService();
}

export function getStorageService(): StorageService {
  if (!activeStorageService) {
    activeStorageService = createStorageService();
  }
  return activeStorageService;
}

export function setStorageServiceForTesting(service: StorageService | null): void {
  activeStorageService = service;
}
