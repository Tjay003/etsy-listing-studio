import { promises as fs, type Dirent } from "node:fs";
import path from "node:path";
import {
  S3Client,
  CopyObjectCommand,
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
} from "@aws-sdk/client-s3";
import {
  QuotaGuardedStorageService,
  SupabaseStorageUsageStore,
  getStorageUsageDb,
} from "./storage-quota-service";

export interface StorageUploadParams {
  key: string;
  body: Buffer | Uint8Array;
  contentType?: string;
}

export interface StorageUploadResult {
  key: string;
  publicUrl: string;
}

export interface StorageCopyParams {
  sourceKey: string;
  destinationKey: string;
  contentType?: string;
  knownSizeBytes?: number;
}

/** Encodes each path segment for S3/R2 `CopySource` headers without escaping `/`. */
export function encodeS3CopySource(bucketName: string, key: string): string {
  const cleanKey = key.replace(/^\/+/, "");
  const encodedKey = cleanKey.split("/").map(encodeURIComponent).join("/");
  return `${encodeURIComponent(bucketName)}/${encodedKey}`;
}

export interface StorageStat {
  size: number;
}

export interface StorageListItem {
  key: string;
  size: number;
}

export interface StorageService {
  upload(params: StorageUploadParams): Promise<StorageUploadResult>;
  copyObject?(params: StorageCopyParams): Promise<StorageUploadResult>;
  download(key: string): Promise<Buffer>;
  delete(key: string): Promise<void>;
  /** Object size, or null when the key does not exist. */
  stat(key: string): Promise<StorageStat | null>;
  /**
   * Every object whose key starts with `prefix` (`""` lists everything).
   * Pages internally. Only maintenance code calls this, never an upload.
   */
  list(prefix: string): Promise<StorageListItem[]>;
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

  async copyObject(params: StorageCopyParams): Promise<StorageUploadResult> {
    const item = this.items.get(params.sourceKey);
    if (!item) {
      throw new Error(`Object not found in storage: ${params.sourceKey}`);
    }
    this.items.set(params.destinationKey, {
      body: Buffer.from(item.body),
      contentType: params.contentType ?? item.contentType,
    });
    return {
      key: params.destinationKey,
      publicUrl: this.getPublicUrl(params.destinationKey),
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

  async stat(key: string): Promise<StorageStat | null> {
    const item = this.items.get(key);
    return item ? { size: item.body.byteLength } : null;
  }

  async list(prefix: string): Promise<StorageListItem[]> {
    const out: StorageListItem[] = [];
    for (const [key, item] of this.items) {
      if (key.startsWith(prefix)) out.push({ key, size: item.body.byteLength });
    }
    return out;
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

  async copyObject(params: StorageCopyParams): Promise<StorageUploadResult> {
    const srcFile = resolveLocalStoragePath(this.root, params.sourceKey);
    const destFile = resolveLocalStoragePath(this.root, params.destinationKey);
    await fs.mkdir(path.dirname(destFile), { recursive: true });
    try {
      await fs.copyFile(srcFile, destFile);
    } catch {
      throw new Error(`Object not found in storage: ${params.sourceKey}`);
    }
    if (params.contentType) {
      await fs.writeFile(`${destFile}.contenttype`, params.contentType, "utf8");
    } else {
      await fs.copyFile(`${srcFile}.contenttype`, `${destFile}.contenttype`).catch(() => {});
    }
    return { key: params.destinationKey, publicUrl: this.getPublicUrl(params.destinationKey) };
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

  async stat(key: string): Promise<StorageStat | null> {
    const file = resolveLocalStoragePath(this.root, key);
    try {
      const info = await fs.stat(file);
      return info.isFile() ? { size: info.size } : null;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw err;
    }
  }

  async list(prefix: string): Promise<StorageListItem[]> {
    const clean = prefix.replace(/\\/g, "/").replace(/^\/+/, "");
    if (clean.split("/").includes("..")) {
      throw new Error(`Invalid storage key: ${prefix}`);
    }
    // Walk the deepest directory the prefix names, then filter by the full prefix.
    const dirPart = clean.includes("/") ? clean.slice(0, clean.lastIndexOf("/")) : "";
    const startDir = dirPart ? resolveLocalStoragePath(this.root, dirPart) : this.root;
    const out: StorageListItem[] = [];
    const walk = async (dir: string): Promise<void> => {
      let entries: Dirent[];
      try {
        entries = await fs.readdir(dir, { withFileTypes: true });
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === "ENOENT") return;
        throw err;
      }
      for (const entry of entries) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          await walk(full);
        } else if (entry.isFile() && !entry.name.endsWith(".contenttype")) {
          const key = path.relative(this.root, full).split(path.sep).join("/");
          if (key.startsWith(clean)) {
            out.push({ key, size: (await fs.stat(full)).size });
          }
        }
      }
    };
    await walk(startDir);
    return out;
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
  maxObjectBytes?: number;
  s3Client?: S3Client;
}

const DEFAULT_MAX_OBJECT_BYTES = 8 * 1024 * 1024; // 8 MB per file

export class S3StorageService implements StorageService {
  private readonly s3: S3Client;
  private readonly bucketName: string;
  private readonly publicBaseUrl: string;
  private readonly maxObjectBytes: number;

  constructor(config: S3StorageConfig) {
    const endpoint =
      config.endpoint ||
      (config.accountId
        ? `https://${config.accountId}.r2.cloudflarestorage.com`
        : undefined);

    this.s3 =
      config.s3Client ??
      new S3Client({
        region: "auto",
        endpoint,
        credentials: {
          accessKeyId: config.accessKeyId,
          secretAccessKey: config.secretAccessKey,
        },
      });

    this.bucketName = config.bucketName;
    this.publicBaseUrl = (config.publicBaseUrl || "").replace(/\/+$/, "");
    this.maxObjectBytes =
      config.maxObjectBytes ??
      (Number(process.env.R2_MAX_OBJECT_BYTES) || DEFAULT_MAX_OBJECT_BYTES);
  }

  async upload(params: StorageUploadParams): Promise<StorageUploadResult> {
    const buf = Buffer.isBuffer(params.body)
      ? params.body
      : Buffer.from(params.body);

    if (buf.byteLength > this.maxObjectBytes) {
      throw new Error(
        `R2 free-tier guard: object size (${buf.byteLength} bytes) exceeds per-file limit (${this.maxObjectBytes} bytes).`
      );
    }

    // The Workspace quota and bucket ceiling are checked by QuotaGuardedStorageService
    // against the usage counter; this never lists the bucket.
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

  async copyObject(params: StorageCopyParams): Promise<StorageUploadResult> {
    await this.s3.send(
      new CopyObjectCommand({
        Bucket: this.bucketName,
        CopySource: encodeS3CopySource(this.bucketName, params.sourceKey),
        Key: params.destinationKey,
        ...(params.contentType
          ? { ContentType: params.contentType, MetadataDirective: "REPLACE" }
          : {}),
      })
    );
    return {
      key: params.destinationKey,
      publicUrl: this.getPublicUrl(params.destinationKey),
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

  async stat(key: string): Promise<StorageStat | null> {
    try {
      const res = await this.s3.send(
        new HeadObjectCommand({
          Bucket: this.bucketName,
          Key: key,
        })
      );
      return { size: Number(res.ContentLength) || 0 };
    } catch (err) {
      const e = err as { name?: string; $metadata?: { httpStatusCode?: number } };
      if (e.name === "NotFound" || e.name === "NoSuchKey" || e.$metadata?.httpStatusCode === 404) {
        return null;
      }
      throw err;
    }
  }

  async list(prefix: string): Promise<StorageListItem[]> {
    const out: StorageListItem[] = [];
    let token: string | undefined;
    do {
      const res = await this.s3.send(
        new ListObjectsV2Command({
          Bucket: this.bucketName,
          Prefix: prefix || undefined,
          ContinuationToken: token,
        })
      );
      for (const obj of res.Contents ?? []) {
        if (obj.Key) out.push({ key: obj.Key, size: Number(obj.Size) || 0 });
      }
      token = res.IsTruncated ? res.NextContinuationToken : undefined;
    } while (token);
    return out;
  }

  getPublicUrl(key: string): string {
    const cleanKey = key.replace(/^\/+/, "");
    if (this.publicBaseUrl) {
      return `${this.publicBaseUrl}/${cleanKey}`;
    }
    return `/api/storage/${cleanKey}`;
  }
}

let activeStorageService: StorageService | null = null;

export function createStorageService(): StorageService {
  if (process.env.NODE_ENV === "test" && process.env.FORCE_R2_IN_TEST !== "true") {
    return new MemoryStorageService();
  }

  const accountId = process.env.R2_ACCOUNT_ID;
  const accessKeyId = process.env.R2_ACCESS_KEY_ID;
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY;
  const bucketName = process.env.R2_BUCKET_NAME;
  const publicBaseUrl = process.env.R2_PUBLIC_BASE_URL;

  const inner: StorageService =
    accessKeyId && secretAccessKey && bucketName
      ? new S3StorageService({
          accountId,
          accessKeyId,
          secretAccessKey,
          bucketName,
          publicBaseUrl,
        })
      : new LocalDiskStorageService();

  // Never wrap under NODE_ENV=test: tests inject a guarded service when they need one.
  if (process.env.NODE_ENV === "test") return inner;
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) {
    console.warn(
      "[storage-quota] SUPABASE_SERVICE_ROLE_KEY is not set: uploads are not checked against the Workspace storage quota."
    );
    return inner;
  }
  return new QuotaGuardedStorageService(inner, new SupabaseStorageUsageStore(getStorageUsageDb));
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
