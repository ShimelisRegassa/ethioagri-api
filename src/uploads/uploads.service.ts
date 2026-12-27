import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { AuditService } from '../audit/audit.service';
import { AuthUser, hasEffectiveRole, isSuperAdminUser } from '../auth/auth.types';
import { ApiDomainError } from '../common/api-response';
import { DbService } from '../database/db.service';

export interface UploadedFilePayload {
  originalname: string;
  mimetype: string;
  buffer: Buffer;
  size: number;
}

const ALLOWED_PURPOSES = [
  'VERIFICATION_DOC',
  'DELIVERY_EVIDENCE',
  'LISTING_PHOTO',
  'CV_DOCUMENT',
  'CONSULTATION_ATTACHMENT',
  'PAYMENT_RECEIPT',
  'INPUT_IMAGE',
  'PROFILE_AVATAR',
  'CAROUSEL_IMAGE',
  'AD_BANNER',
  'APPLICATION_DOC',
  'QA_ATTACHMENT',
  'COMPLAINT_EVIDENCE',
  'CONTENT_IMAGE',
  'MACHINERY_IMAGE',
  'VEHICLE_IMAGE',
  'WAREHOUSE_IMAGE',
  'AI_DIAGNOSIS_IMAGE',
] as const;
type UploadPurpose = (typeof ALLOWED_PURPOSES)[number];

interface DetectedFileType {
  mimeType:
    | 'image/jpeg'
    | 'image/png'
    | 'image/webp'
    | 'application/pdf'
    | 'application/msword'
    | 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  ext: 'jpg' | 'png' | 'webp' | 'pdf' | 'doc' | 'docx';
}

function detectFileSignature(buf: Buffer, allowOfficeDocs = false): DetectedFileType | null {
  if (!buf || buf.length < 12) return null;
  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { mimeType: 'image/jpeg', ext: 'jpg' };
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return { mimeType: 'image/png', ext: 'png' };
  }
  // WebP: RIFF....WEBP
  if (buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') {
    return { mimeType: 'image/webp', ext: 'webp' };
  }
  // PDF: %PDF-
  if (buf.subarray(0, 5).toString('ascii') === '%PDF-') {
    return { mimeType: 'application/pdf', ext: 'pdf' };
  }
  if (allowOfficeDocs) {
    // DOC (OLE2 Compound File): D0 CF 11 E0 A1 B1 1A E1
    if (
      buf[0] === 0xd0 &&
      buf[1] === 0xcf &&
      buf[2] === 0x11 &&
      buf[3] === 0xe0 &&
      buf[4] === 0xa1 &&
      buf[5] === 0xb1 &&
      buf[6] === 0x1a &&
      buf[7] === 0xe1
    ) {
      return { mimeType: 'application/msword', ext: 'doc' };
    }
    // DOCX (ZIP container containing word/ entries or [Content_Types].xml)
    if (buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04) {
      const scan = buf.subarray(0, Math.min(buf.length, 65536)).toString('latin1');
      if (scan.includes('word/') || scan.includes('[Content_Types].xml')) {
        return {
          mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
          ext: 'docx',
        };
      }
    }
  }
  return null;
}

@Injectable()
export class UploadsService {
  private readonly uploadDir: string;

  constructor(
    @Inject(DbService) private readonly db: DbService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {
    this.uploadDir = process.env.UPLOAD_DIR || path.resolve(process.cwd(), '.data/uploads');
    fs.mkdirSync(this.uploadDir, { recursive: true });
  }

  async saveValidatedUpload(user: AuthUser, file: UploadedFilePayload | undefined, purposeRaw?: string) {
    if (!file || !file.buffer || file.buffer.length === 0) {
      throw new ApiDomainError('VALIDATION_ERROR', 'File is required', HttpStatus.BAD_REQUEST);
    }
    if (file.size > 10 * 1024 * 1024 || file.buffer.length > 10 * 1024 * 1024) {
      throw new ApiDomainError('VALIDATION_ERROR', 'File size exceeds 10MB limit', HttpStatus.BAD_REQUEST);
    }

    const purpose = ((purposeRaw || 'LISTING_PHOTO').toUpperCase() as UploadPurpose);
    if (!ALLOWED_PURPOSES.includes(purpose)) {
      throw new ApiDomainError('VALIDATION_ERROR', 'Invalid upload purpose', HttpStatus.BAD_REQUEST);
    }

    const allowOffice = purpose === 'CV_DOCUMENT' || purpose === 'APPLICATION_DOC';
    const sig = detectFileSignature(file.buffer, allowOffice);
    if (!sig) {
      throw new ApiDomainError(
        'INVALID_FILE_TYPE',
        allowOffice
          ? 'Only valid PDF, DOC, DOCX, or JPEG/PNG/WebP files are allowed'
          : 'Only valid JPEG, PNG, WebP images or PDF documents are allowed',
        HttpStatus.BAD_REQUEST,
      );
    }

    const storedName = `${crypto.randomUUID()}.${sig.ext}`;
    const sha256 = crypto.createHash('sha256').update(file.buffer).digest('hex');
    const safeOriginal = path.basename(file.originalname || storedName).replace(/[^\w.\- ()]/g, '_').slice(0, 120);
    const cloudUrl = await this.uploadToCloudinaryIfConfigured(file.buffer, sig.mimeType, storedName, purpose);
    if (!cloudUrl) {
      const fullPath = path.join(this.uploadDir, storedName);
      fs.mkdirSync(this.uploadDir, { recursive: true });
      fs.writeFileSync(fullPath, file.buffer);
    }

    const res = await this.db.query<{
      id: string;
      stored_name: string;
      mime_type: string;
      size_bytes: number;
      sha256: string;
      purpose: string;
      original_name: string;
    }>(
      `INSERT INTO file_attachments (uploaded_by, purpose, original_name, stored_name, mime_type, size_bytes, sha256, storage_url)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING id, stored_name, mime_type, size_bytes, sha256, purpose, original_name`,
      [user.id, purpose, safeOriginal, storedName, sig.mimeType, file.buffer.length, sha256, cloudUrl],
    );

    await this.audit.log({
      actorId: user.id,
      action: 'FILE_UPLOADED',
      targetType: 'ATTACHMENT',
      targetId: res.rows[0].id,
      reason: `${purpose} (${sig.mimeType}, ${file.buffer.length} bytes)`,
    });

    const isPublicImage = this.isPublicImagePurpose(purpose);

    return {
      ...res.rows[0],
      url: cloudUrl && isPublicImage ? cloudUrl : `/api/v1/uploads/${storedName}`,
    };
  }

  async savePublicApplicationUpload(file: UploadedFilePayload | undefined, purposeRaw?: string) {
    if (!file || !file.buffer || file.buffer.length === 0) {
      throw new ApiDomainError('VALIDATION_ERROR', 'File is required', HttpStatus.BAD_REQUEST);
    }
    if (file.size > 10 * 1024 * 1024 || file.buffer.length > 10 * 1024 * 1024) {
      throw new ApiDomainError('VALIDATION_ERROR', 'File size exceeds 10MB limit', HttpStatus.BAD_REQUEST);
    }

    const purpose = ((purposeRaw || 'APPLICATION_DOC').toUpperCase() as UploadPurpose);
    if (purpose !== 'APPLICATION_DOC' && purpose !== 'CV_DOCUMENT') {
      throw new ApiDomainError('FORBIDDEN', 'Public uploads are limited to recruitment application documents', HttpStatus.FORBIDDEN);
    }

    const sig = detectFileSignature(file.buffer, true);
    if (!sig) {
      throw new ApiDomainError(
        'INVALID_FILE_TYPE',
        'Only valid PDF, DOC, DOCX, or JPEG/PNG/WebP files are allowed',
        HttpStatus.BAD_REQUEST,
      );
    }

    const storedName = `${crypto.randomUUID()}.${sig.ext}`;
    const sha256 = crypto.createHash('sha256').update(file.buffer).digest('hex');
    const safeOriginal = path.basename(file.originalname || storedName).replace(/[^\w.\- ()]/g, '_').slice(0, 120);
    const cloudUrl = await this.uploadToCloudinaryIfConfigured(file.buffer, sig.mimeType, storedName, purpose);
    if (!cloudUrl) {
      const fullPath = path.join(this.uploadDir, storedName);
      fs.mkdirSync(this.uploadDir, { recursive: true });
      fs.writeFileSync(fullPath, file.buffer);
    }

    const res = await this.db.query<{
      id: string;
      stored_name: string;
      mime_type: string;
      size_bytes: number;
      sha256: string;
      purpose: string;
      original_name: string;
    }>(
      `INSERT INTO file_attachments (uploaded_by, purpose, original_name, stored_name, mime_type, size_bytes, sha256, storage_url)
       VALUES (NULL, $1, $2, $3, $4, $5, $6, $7)
       RETURNING id, stored_name, mime_type, size_bytes, sha256, purpose, original_name`,
      [purpose, safeOriginal, storedName, sig.mimeType, file.buffer.length, sha256, cloudUrl],
    );

    await this.audit.log({
      actorId: null,
      action: 'PUBLIC_APPLICATION_FILE_UPLOADED',
      targetType: 'ATTACHMENT',
      targetId: res.rows[0].id,
      reason: `${purpose} (${sig.mimeType}, ${file.buffer.length} bytes)`,
    });

    return {
      ...res.rows[0],
      url: `/api/v1/uploads/${storedName}`,
    };
  }

  async resolveAttachmentForRead(storedNameRaw: string, user?: AuthUser) {
    const safeName = path.basename(storedNameRaw);
    if (!/^[0-9a-f-]{36}\.(jpg|png|webp|pdf|doc|docx)$/i.test(safeName)) {
      throw new ApiDomainError('NOT_FOUND', 'Attachment not found', HttpStatus.NOT_FOUND);
    }

    const res = await this.db.query<{
      id: string;
      uploaded_by: string | null;
      purpose: UploadPurpose;
      original_name: string;
      stored_name: string;
      mime_type: string;
      storage_url: string | null;
    }>(`SELECT id, uploaded_by, purpose, original_name, stored_name, mime_type, storage_url FROM file_attachments WHERE stored_name = $1`, [
      safeName,
    ]);

    if (res.rowCount === 0) {
      throw new ApiDomainError('NOT_FOUND', 'Attachment not found', HttpStatus.NOT_FOUND);
    }

    const row = res.rows[0];
    if (row.purpose === 'VERIFICATION_DOC' || row.purpose === 'CV_DOCUMENT' || row.purpose === 'APPLICATION_DOC') {
      if (!user) {
        throw new ApiDomainError('UNAUTHORIZED', 'Authentication required for sensitive documents', HttpStatus.UNAUTHORIZED);
      }
      const isReviewer =
        isSuperAdminUser(user) ||
        hasEffectiveRole(user, 'USER_ADMIN', 'CONSULTANT_ADMIN', 'HR_ADMIN', 'SUPPORT_ADMIN', 'AGRICULTURAL_COORDINATOR');
      if (row.uploaded_by !== user.id && !isReviewer) {
        let isApplicantOwner = false;
        if (row.purpose === 'CV_DOCUMENT' || row.purpose === 'APPLICATION_DOC') {
          const urlRef = `/api/v1/uploads/${safeName}`;
          const appRes = await this.db.query(
            `SELECT 1 FROM job_applications
             WHERE applicant_user_id = $1 AND documents_json::text LIKE $2
             LIMIT 1`,
            [user.id, `%${urlRef}%`],
          );
          isApplicantOwner = appRes.rowCount > 0;
        }
        if (!isApplicantOwner) {
          throw new ApiDomainError('FORBIDDEN', 'You are not authorized to access this document', HttpStatus.FORBIDDEN);
        }
      }
    } else if (row.purpose === 'DELIVERY_EVIDENCE') {
      if (!user) {
        throw new ApiDomainError('UNAUTHORIZED', 'Authentication required for delivery evidence', HttpStatus.UNAUTHORIZED);
      }
      const isStaff =
        isSuperAdminUser(user) ||
        hasEffectiveRole(user, 'LOGISTICS_ADMIN', 'SUPPORT_ADMIN', 'MARKETPLACE_ADMIN', 'FINANCE_ADMIN');
      if (row.uploaded_by !== user.id && !isStaff) {
        // Permit order participants (buyer, seller, or assigned transport provider) referenced in delivery_events
        const urlRef = `/api/v1/uploads/${safeName}`;
        const partRes = await this.db.query(
          `SELECT 1 FROM delivery_events de
           JOIN orders o ON o.id = de.order_id
           JOIN farmer_profiles fp ON fp.id = o.farmer_id
           LEFT JOIN delivery_arrangements da ON da.id = de.delivery_arrangement_id
           LEFT JOIN transport_requests tr ON tr.delivery_arrangement_id = da.id
           LEFT JOIN order_transport_bookings otb ON otb.transport_request_id = tr.id
           WHERE (o.buyer_id = $1 OR fp.user_id = $1 OR otb.transport_provider_id = $1)
             AND de.evidence_reference LIKE $2
           UNION ALL
           SELECT 1 FROM input_orders io
           JOIN suppliers s ON s.id = io.supplier_id
           WHERE (io.buyer_user_id = $1 OR s.user_id = $1)
             AND io.delivery_evidence_url LIKE $2
           UNION ALL
           SELECT 1 FROM transport_bookings tb
           JOIN transport_services ts ON ts.id = tb.service_id
           WHERE (tb.requester_user_id = $1 OR ts.provider_user_id = $1)
             AND tb.delivery_evidence_url LIKE $2
           LIMIT 1`,
          [user.id, `%${urlRef}%`],
        );
        if (partRes.rowCount === 0) {
          throw new ApiDomainError('FORBIDDEN', 'Only order participants or authorized staff may view this delivery evidence', HttpStatus.FORBIDDEN);
        }
      }
    } else if (row.purpose === 'CONSULTATION_ATTACHMENT') {
      if (!user) {
        throw new ApiDomainError('UNAUTHORIZED', 'Authentication required for consultation attachments', HttpStatus.UNAUTHORIZED);
      }
      const isStaff = isSuperAdminUser(user) || hasEffectiveRole(user, 'CONSULTANT_ADMIN');
      if (row.uploaded_by !== user.id && !isStaff) {
        const urlRef = `/api/v1/uploads/${safeName}`;
        const partRes = await this.db.query(
          `SELECT 1 FROM consultation_messages cm
           JOIN consultations c ON c.id = cm.consultation_id
           JOIN farmer_profiles fp ON fp.id = c.farmer_id
           JOIN experts e ON e.id = c.expert_id
           WHERE (fp.user_id = $1 OR e.user_id = $1) AND cm.attachment_url LIKE $2
           UNION ALL
           SELECT 1 FROM consultations c
           JOIN farmer_profiles fp ON fp.id = c.farmer_id
           JOIN experts e ON e.id = c.expert_id
           WHERE (fp.user_id = $1 OR e.user_id = $1) AND c.attachment_url LIKE $2
           LIMIT 1`,
          [user.id, `%${urlRef}%`],
        );
        if (partRes.rowCount === 0) {
          throw new ApiDomainError('FORBIDDEN', 'Only consultation participants may view this attachment', HttpStatus.FORBIDDEN);
        }
      }
    } else if (row.purpose === 'PAYMENT_RECEIPT') {
      if (!user) {
        throw new ApiDomainError('UNAUTHORIZED', 'Authentication required for payment receipts', HttpStatus.UNAUTHORIZED);
      }
      const isFin = isSuperAdminUser(user) || hasEffectiveRole(user, 'FINANCE_ADMIN');
      if (row.uploaded_by !== user.id && !isFin) {
        const urlRef = `/api/v1/uploads/${safeName}`;
        const partRes = await this.db.query(
          `SELECT 1 FROM payments p
           JOIN orders o ON o.id = p.order_id
           JOIN farmer_profiles fp ON fp.id = o.farmer_id
           WHERE (o.buyer_id = $1 OR fp.user_id = $1)
             AND (p.receipt_url LIKE $2 OR p.provider_reference LIKE $2)
           UNION ALL
           SELECT 1 FROM input_orders io
           JOIN suppliers s ON s.id = io.supplier_id
           WHERE (io.buyer_user_id = $1 OR s.user_id = $1)
             AND (io.receipt_url LIKE $2 OR io.transport_receipt_url LIKE $2)
           UNION ALL
           SELECT 1 FROM delivery_arrangements da
           JOIN orders o ON o.id = da.order_id
           JOIN farmer_profiles fp ON fp.id = o.farmer_id
           LEFT JOIN transport_requests tr ON tr.delivery_arrangement_id = da.id
           LEFT JOIN order_transport_bookings otb ON otb.transport_request_id = tr.id
           WHERE (o.buyer_id = $1 OR fp.user_id = $1 OR otb.transport_provider_id = $1)
             AND da.transport_receipt_url LIKE $2
           UNION ALL
           SELECT 1 FROM transport_bookings tb
           JOIN transport_services ts ON ts.id = tb.service_id
           WHERE (tb.requester_user_id = $1 OR ts.provider_user_id = $1) AND tb.receipt_url LIKE $2
           UNION ALL
           SELECT 1 FROM machinery_bookings mb
           JOIN machinery_equipment me ON me.id = mb.equipment_id
           WHERE (mb.requester_user_id = $1 OR me.provider_user_id = $1) AND mb.receipt_url LIKE $2
           UNION ALL
           SELECT 1 FROM storage_bookings sb
           JOIN warehouses w ON w.id = sb.warehouse_id
           WHERE (sb.requester_user_id = $1 OR w.provider_user_id = $1) AND sb.receipt_url LIKE $2
           LIMIT 1`,
          [user.id, `%${urlRef}%`],
        );
        if (partRes.rowCount === 0) {
          throw new ApiDomainError('FORBIDDEN', 'Only order participants or finance staff may view this receipt', HttpStatus.FORBIDDEN);
        }
      }
    } else if (row.purpose === 'COMPLAINT_EVIDENCE') {
      if (!user) {
        throw new ApiDomainError('UNAUTHORIZED', 'Authentication required for complaint evidence', HttpStatus.UNAUTHORIZED);
      }
      const isStaff =
        isSuperAdminUser(user) ||
        hasEffectiveRole(user, 'SUPPORT_ADMIN', 'MARKETPLACE_ADMIN', 'LOGISTICS_ADMIN', 'FINANCE_ADMIN');
      if (row.uploaded_by !== user.id && !isStaff) {
        const urlRef = `/api/v1/uploads/${safeName}`;
        const ownRes = await this.db.query(
          `SELECT 1 FROM complaints WHERE reporter_id = $1 AND evidence_url LIKE $2 LIMIT 1`,
          [user.id, `%${urlRef}%`],
        );
        if (ownRes.rowCount === 0) {
          throw new ApiDomainError('FORBIDDEN', 'Only complaint owner or support officers may view this evidence', HttpStatus.FORBIDDEN);
        }
      }
    }

    const fullPath = path.join(this.uploadDir, safeName);
    if (!row.storage_url && !fs.existsSync(fullPath)) {
      throw new ApiDomainError('NOT_FOUND', 'Attachment file missing from storage', HttpStatus.NOT_FOUND);
    }

    return {
      fullPath,
      storageUrl: row.storage_url,
      purpose: row.purpose,
      storedName: safeName,
      mimeType: row.mime_type,
      originalName: row.original_name,
      isAttachmentDownload:
        row.mime_type === 'application/pdf' ||
        row.mime_type === 'application/msword' ||
        row.mime_type === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    };
  }

  private isPublicImagePurpose(purpose: UploadPurpose): boolean {
    return [
      'LISTING_PHOTO',
      'INPUT_IMAGE',
      'PROFILE_AVATAR',
      'CAROUSEL_IMAGE',
      'AD_BANNER',
      'CONTENT_IMAGE',
      'MACHINERY_IMAGE',
      'VEHICLE_IMAGE',
      'WAREHOUSE_IMAGE',
    ].includes(purpose);
  }

  async fetchCloudBytes(storageUrl: string, purpose: UploadPurpose, storedName: string): Promise<Buffer | null> {
    if (this.isPublicImagePurpose(purpose)) {
      const upstream = await fetch(storageUrl);
      return upstream.ok ? Buffer.from(await upstream.arrayBuffer()) : null;
    }
    const cloudName = process.env.CLOUDINARY_CLOUD_NAME?.trim();
    const apiKey = process.env.CLOUDINARY_API_KEY?.trim();
    const apiSecret = process.env.CLOUDINARY_API_SECRET?.trim();
    if (!cloudName || !apiKey || !apiSecret) {
      const upstream = await fetch(storageUrl);
      return upstream.ok ? Buffer.from(await upstream.arrayBuffer()) : null;
    }
    const ext = path.extname(storedName).replace(/^\./, '') || 'bin';
    const publicId = `ethioagri/${purpose.toLowerCase()}/${storedName.replace(/\.[^.]+$/, '')}`;
    const resourceType = ['pdf', 'doc', 'docx'].includes(ext.toLowerCase()) ? 'raw' : 'image';
    const timestamp = Math.floor(Date.now() / 1000).toString();
    const sigBase = `attachment=false&format=${ext}&public_id=${publicId}&timestamp=${timestamp}&type=authenticated${apiSecret}`;
    const signature = crypto.createHash('sha1').update(sigBase).digest('hex');
    const qs = new URLSearchParams({
      api_key: apiKey,
      attachment: 'false',
      format: ext,
      public_id: publicId,
      signature,
      timestamp,
      type: 'authenticated',
    });
    const upstream = await fetch(`https://api.cloudinary.com/v1_1/${encodeURIComponent(cloudName)}/${resourceType}/download?${qs.toString()}`);
    if (upstream.ok) return Buffer.from(await upstream.arrayBuffer());
    const fallback = await fetch(storageUrl);
    return fallback.ok ? Buffer.from(await fallback.arrayBuffer()) : null;
  }

  private async uploadToCloudinaryIfConfigured(
    buffer: Buffer,
    mimeType: string,
    storedName: string,
    purpose: UploadPurpose,
  ): Promise<string | null> {
    const cloudName = process.env.CLOUDINARY_CLOUD_NAME?.trim();
    const apiKey = process.env.CLOUDINARY_API_KEY?.trim();
    const apiSecret = process.env.CLOUDINARY_API_SECRET?.trim();
    if (!cloudName || !apiKey || !apiSecret) return null;

    const timestamp = Math.floor(Date.now() / 1000).toString();
    const folder = `ethioagri/${purpose.toLowerCase()}`;
    const publicId = storedName.replace(/\.[^.]+$/, '');
    const isPublic = this.isPublicImagePurpose(purpose);
    const sigBase = isPublic
      ? `folder=${folder}&public_id=${publicId}&timestamp=${timestamp}${apiSecret}`
      : `folder=${folder}&public_id=${publicId}&timestamp=${timestamp}&type=authenticated${apiSecret}`;
    const signature = crypto.createHash('sha1').update(sigBase).digest('hex');

    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(buffer)], { type: mimeType }), storedName);
    form.append('api_key', apiKey);
    form.append('timestamp', timestamp);
    form.append('folder', folder);
    form.append('public_id', publicId);
    if (!isPublic) form.append('type', 'authenticated');
    form.append('signature', signature);

    const resp = await fetch(`https://api.cloudinary.com/v1_1/${encodeURIComponent(cloudName)}/auto/upload`, {
      method: 'POST',
      body: form,
    });
    if (!resp.ok) {
      throw new ApiDomainError('UPLOAD_FAILED', 'Cloud file upload failed', HttpStatus.BAD_GATEWAY);
    }
    const json = (await resp.json()) as { secure_url?: string };
    if (!json.secure_url) {
      throw new ApiDomainError('UPLOAD_FAILED', 'Cloud file URL missing', HttpStatus.BAD_GATEWAY);
    }
    return json.secure_url;
  }
}
