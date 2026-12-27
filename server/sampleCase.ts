import crypto from 'crypto';
import type { CaseRecord, CollectionRecord, DocumentChunk, DocumentPage, DocumentRecord, IngestionJob, WebSourceRecord } from './types.js';
import { chunkPagesIntoEvidence, classifyDocument, cleanPageText } from './parser.js';
import { sha256 } from './security.js';

/**
 * Generates a realistic, user-isolated fictional Indian commercial dispute case:
 * Kavya Textiles Pvt. Ltd. v. Horizon Logistics India LLP
 * Intentionally includes contradictory notices, noisy OCR scan, missing price Annex C,
 * unsigned addendum note, proviso/negation clauses, Indian Contract Act extracts,
 * and a timestamped board meeting audio transcript.
 */
export function buildSampleCaseBundle(userId: string, userEmail: string): {
  caseRecord: CaseRecord;
  collections: CollectionRecord[];
  documents: DocumentRecord[];
  pages: DocumentPage[];
  chunks: DocumentChunk[];
  jobs: IngestionJob[];
  webSources: WebSourceRecord[];
} {
  const now = new Date().toISOString();
  const caseId = `case_${crypto.randomUUID().slice(0, 12)}`;

  const caseRecord: CaseRecord = {
    id: caseId,
    ownerId: userId,
    title: 'Kavya Textiles Pvt. Ltd. v. Horizon Logistics India LLP',
    referenceCode: 'ARB-MUM-2024-019',
    jurisdiction: 'India — Maharashtra (Mumbai)',
    courtOrForum: 'Commercial Division, Bombay High Court (Pre-Arbitration)',
    caseType: 'Commercial Contract Dispute (Fictional Sample)',
    description:
      'Fictional practice matter involving delayed monsoon textile shipments, a contested Force Majeure notice proviso, a missing Annex C rate sheet, and an unsigned scanned freight invoice.',
    isSample: true,
    members: [
      {
        userId,
        email: userEmail,
        memberRole: 'owner',
        addedAt: now,
      },
    ],
    createdAt: now,
    updatedAt: now,
  };

  const colContracts: CollectionRecord = {
    id: `col_${crypto.randomUUID().slice(0, 10)}`,
    caseId,
    name: 'Agreements & Notices',
    description: 'Master contract, legal notice, and respondent reply correspondence.',
    createdBy: userId,
    createdAt: now,
  };
  const colEvidence: CollectionRecord = {
    id: `col_${crypto.randomUUID().slice(0, 10)}`,
    caseId,
    name: 'Invoices, Transcripts & Law',
    description: 'Scanned freight invoice, audio minutes, and statutory provisions.',
    createdBy: userId,
    createdAt: now,
  };

  const rawDocs: Array<{
    title: string;
    filename: string;
    collectionId: string;
    documentDate: string;
    tags: string[];
    mimeType: string;
    pages: Array<{ rawText: string; ocrSource: 'native' | 'gemini_vision' | 'transcript'; hasPreciseCoords: boolean }>;
  }> = [
    {
      title: 'Master Logistics Services Agreement (v2)',
      filename: 'Master_Logistics_Agreement_v2.txt',
      collectionId: colContracts.id,
      documentDate: '2024-01-15',
      tags: ['contract', 'force-majeure', 'missing-annex'],
      mimeType: 'text/plain',
      pages: [
        {
          ocrSource: 'native',
          hasPreciseCoords: true,
          rawText: `MASTER LOGISTICS SERVICES AGREEMENT
Between: Kavya Textiles Pvt. Ltd. (Mumbai) ("Client") and Horizon Logistics India LLP ("Carrier").
Effective Date: 15 January 2024. Governing Law: Laws of India. Courts at Mumbai shall have exclusive jurisdiction, subject to Clause 14 Arbitration.

Clause 4.2 Delivery Obligation
The Carrier shall deliver dispatched garment consignments from Bhiwandi hub to designated retail depots within 48 hours of handover, excluding declared national holidays.

Schedule B — Optional Expedited Air Service
Air-cargo dispatch within 18 hours is an optional service available only upon separate written purchase order by the Client and is not mandatory under Clause 4.2.

Clause 6.1 Pricing & Liability Cap
Standard freight charges shall be governed solely by Annex C ("Rate Schedule"). NOTE: Annex C is NOT attached to this executed copy and remains "TBD — to be finalised separately." The Carrier's aggregate liability for delay shall not exceed 100% of the applicable freight fee listed in Annex C.

Clause 9.1 Force Majeure (Proviso)
Neither party shall be liable for failure or delay caused by events beyond reasonable control, including severe flooding or government road closures; PROVIDED THAT the affected party notifies the other party in writing within 72 hours of the event commencing and takes reasonable steps to mitigate losses. Failure to deliver written notice within 72 hours bars reliance on Force Majeure.

Execution Block: Signed by Client Director (Ananya Mehta) on 15 January 2024. Carrier signature block appears blank in this scanned copy — [uncertain: unsigned counter-party copy].`,
        },
      ],
    },
    {
      title: 'Scanned Freight Invoice #HL-2024-089 (Noisy OCR)',
      filename: 'Invoice_HL_2024_089_scan.pdf',
      collectionId: colEvidence.id,
      documentDate: '2024-07-29',
      tags: ['invoice', 'noisy-ocr', 'amount-flagged'],
      mimeType: 'application/pdf',
      pages: [
        {
          ocrSource: 'gemini_vision',
          hasPreciseCoords: false,
          rawText: `CONFIDENTIAL WATERMARK
CONFIDENTIAL WATERMARK
Scanned by MobileCam Free
Page 1 of 1
====================================
HORIZON LOGISTICS INDIA LLP — TAX INVOICE #HL-2024-089
INTERNAL COPY
Invoice Date: 29 July 2024 | Consignment Ref: KT-MUM-772
Dispatched: 19 July 2024 | Actual Delivery: 25 July 2024 (6 days elapsed)
Route: Bhiwandi Warehouse -> Pune & Ahmedabad Depots
Billed Freight Total: ₹1?,45,000 [uncertain: blurred digit between 1 and 4 — verify original scan]
Optional Expedited Surcharge (unapproved): ₹3,20,000
Remarks: Monsoon waterlogging cited verbally by driver. No Annex C rate card referenced.
Authorised Signatory: [smudged signature — unsigned / unreadable]
____________________________________
Scanned by MobileCam Free`,
        },
      ],
    },
    {
      title: 'Claimant Legal Notice (14 Aug 2024)',
      filename: 'Legal_Notice_14_Aug_2024.docx',
      collectionId: colContracts.id,
      documentDate: '2024-08-14',
      tags: ['notice', 'allegation', 'breach'],
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      pages: [
        {
          ocrSource: 'native',
          hasPreciseCoords: true,
          rawText: `LEGAL NOTICE — WITHOUT PREJUDICE
Date: 14 August 2024
From: Advocate R. Deshmukh (Counsel for Kavya Textiles Pvt. Ltd.)
To: Horizon Logistics India LLP

1. Breach Allegation: Kavya Textiles alleges that Consignment KT-MUM-772 handed over on 19 July 2024 was delivered on 25 July 2024, exceeding the mandatory 48-hour delivery window under Clause 4.2 by four days.

2. Loss Claimed (Allegation): The Claimant demands ₹18,50,000 toward missed festive retail display losses and rejects the optional ₹3,20,000 air-cargo surcharge as unapproved. Note: These figures represent the Claimant's unilateral allegation, not an adjudicated finding.

3. Force Majeure Objection: No written Force Majeure notice was received within 72 hours of 19 July 2024 as required by the proviso in Clause 9.1.

4. Demand: Respond within 15 days or the Claimant will invoke Arbitration under Clause 14 at Mumbai.`,
        },
      ],
    },
    {
      title: 'Respondent Reply & Settlement Proposal (22 Aug 2024)',
      filename: 'Respondent_Reply_22_Aug_2024.txt',
      collectionId: colContracts.id,
      documentDate: '2024-08-22',
      tags: ['reply', 'contradiction', 'proposal'],
      mimeType: 'text/plain',
      pages: [
        {
          ocrSource: 'native',
          hasPreciseCoords: true,
          rawText: `EMAIL REPLY — WITHOUT PREJUDICE (SETTLEMENT DISCUSSION)
Date: 22 August 2024
From: Vikram Nair, Operations Head, Horizon Logistics India LLP

1. Contradiction on Date of Notice: Contrary to your Legal Notice, our team states that heavy rains shut NH-48 starting 19 July 2024 and that an internal WhatsApp alert was sent to your floor supervisor on 20 July 2024. Formal email notice was dispatched on 24 July 2024 (five days after disruption began).

2. Denial of Binding Agreement Terms: Horizon notes that the Master Agreement copy on file does not bear Horizon's counter-signature and Annex C pricing was never signed. Therefore, Horizon disputes liability of ₹18,50,000 and asserts that any liability cap cannot be calculated without Annex C.

3. Commercial Target & Proposal (Not an Admission): To preserve the relationship, Horizon sets an internal target of resuming normal dispatch SLAs by October 2024 and proposes an optional 10% warehousing discount for Q4 2024 if the dispute is settled at ₹2,00,000.`,
        },
      ],
    },
    {
      title: 'Indian Contract Act, 1872 — Sections 56 & 73 Extract',
      filename: 'Indian_Contract_Act_1872_s56_s73.txt',
      collectionId: colEvidence.id,
      documentDate: '1872-04-25',
      tags: ['statute', 'india', 'student-reference'],
      mimeType: 'text/plain',
      pages: [
        {
          ocrSource: 'native',
          hasPreciseCoords: true,
          rawText: `THE INDIAN CONTRACT ACT, 1872 (ACT NO. 9 OF 1872) — RELEVANT EXTRACTS

Section 56 — Agreement to do impossible act (Doctrine of Frustration)
A contract to do an act which, after the contract is made, becomes impossible, or, by reason of some event which the promisor could not prevent, unlawful, becomes void when the act becomes impossible or unlawful. Temporary commercial difficulty or delay alone does not automatically render a contract impossible under Indian law unless the foundation of performance is destroyed.

Section 73 — Compensation for loss or damage caused by breach of contract
When a contract has been broken, the party who suffers by such breach is entitled to receive, from the party who has broken the contract, compensation for any loss or damage caused to him thereby, which naturally arose in the usual course of things from such breach, or which the parties knew, when they made the contract, to be likely to result from the breach of it. Such compensation is not to be given for any remote and indirect loss or damage sustained by reason of the breach.

Student Note: Parties must still prove causation and actual quantum of loss; contractual notice provisos and unsigned pricing schedules directly affect whether damages are capped or remote.`,
        },
      ],
    },
    {
      title: 'Board Review Audio Transcript (26 Aug 2024)',
      filename: 'Board_Review_26_Aug_2024.mp3',
      collectionId: colEvidence.id,
      documentDate: '2024-08-26',
      tags: ['audio', 'transcript', 'timestamped'],
      mimeType: 'audio/mpeg',
      pages: [
        {
          ocrSource: 'transcript',
          hasPreciseCoords: false,
          rawText: `[00:01:12] Finance Lead (Meera Joshi): We reviewed the file and confirmed Annex C rate schedule is missing from both Kavya's and Horizon's folders. Nobody can verify whether Invoice #HL-2024-089 should be ₹1,45,000 or ₹14,50,000 without the original bank copy.

[00:03:45] Operations Counsel (Karan Rao): Horizon admitted internally that the formal written Force Majeure email went out on 24 July 2024, which is five days after the 19 July road closure — beyond the 72-hour proviso in Clause 9.1.

[00:06:18] Managing Director (Ananya Mehta): Remember that Horizon's 10% warehousing discount is only a settlement proposal, not a binding obligation. Also check whether the unsigned v2 Agreement was ever acted upon through earlier paid invoices.`,
        },
      ],
    },
  ];

  const documents: DocumentRecord[] = [];
  const pages: DocumentPage[] = [];
  const chunks: DocumentChunk[] = [];
  const jobs: IngestionJob[] = [];

  for (const d of rawDocs) {
    const docId = `doc_${crypto.randomUUID().slice(0, 12)}`;
    const fullRaw = d.pages.map((p) => p.rawText).join('\n\n');
    const docKind = classifyDocument(d.title, fullRaw, d.filename);
    const uncertaintyNotes: string[] = [];
    const docPages: DocumentPage[] = [];

    d.pages.forEach((p, idx) => {
      const cleaned = cleanPageText(p.rawText);
      cleaned.uncertaintyFlags.forEach((f) => uncertaintyNotes.push(`${f.term}: ${f.reason}`));
      const pageRec: DocumentPage = {
        id: `pg_${crypto.randomUUID().slice(0, 12)}`,
        documentId: docId,
        caseId,
        versionNumber: 1,
        pageNumber: idx + 1,
        rawText: p.rawText,
        cleanedText: cleaned.cleanedText,
        ocrSource: p.ocrSource,
        qualityScore: cleaned.qualityScore,
        hasPreciseCoords: p.hasPreciseCoords,
        boundingBoxes: [],
        uncertaintyFlags: cleaned.uncertaintyFlags,
        suppressedNoise: cleaned.suppressedNoise,
      };
      docPages.push(pageRec);
      pages.push(pageRec);
    });

    const docChunks = chunkPagesIntoEvidence(
      docId,
      caseId,
      1,
      docKind,
      caseRecord.jurisdiction,
      d.documentDate,
      docPages
    );
    chunks.push(...docChunks);

    documents.push({
      id: docId,
      caseId,
      collectionId: d.collectionId,
      uploadedBy: userId,
      title: d.title,
      originalFilename: d.filename,
      mimeType: d.mimeType,
      fileSizeBytes: Buffer.byteLength(fullRaw, 'utf8'),
      contentHash: sha256(fullRaw),
      docKind,
      jurisdiction: caseRecord.jurisdiction,
      documentDate: d.documentDate,
      tags: d.tags,
      currentVersion: 1,
      versions: [
        {
          versionNumber: 1,
          note: 'Initial fictional sample document',
          createdBy: userId,
          createdAt: now,
        },
      ],
      pageCount: docPages.length,
      status: 'ready',
      progressPct: 100,
      isDisabled: false,
      isSelected: true,
      hasUncertaintyFlags: uncertaintyNotes.length > 0,
      uncertaintyNotes,
      mediaDurationSec: d.mimeType.startsWith('audio/') ? 420 : undefined,
      createdAt: now,
      updatedAt: now,
    });

    jobs.push({
      id: `job_${crypto.randomUUID().slice(0, 10)}`,
      caseId,
      documentId: docId,
      jobType: 'ingest',
      status: 'completed',
      attempts: 1,
      maxAttempts: 3,
      cursorOffset: docPages.length,
      batchSize: 3,
      totalItems: docPages.length,
      processedItems: docPages.length,
      nextRunAt: now,
      createdAt: now,
      updatedAt: now,
    });
  }

  return {
    caseRecord,
    collections: [colContracts, colEvidence],
    documents,
    pages,
    chunks,
    jobs,
    webSources: [],
  };
}
