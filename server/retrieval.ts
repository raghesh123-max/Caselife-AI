import type {
  ClaimKind,
  ComparisonRow,
  DocumentChunk,
  ResearchLanguage,
  StoreState,
  StructuredFinding,
  VerifiedCitation,
} from './types.js';
import type { EvidencePacketItem } from './gemini.js';
import { isCaseMember } from './store.js';

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 2 && !['the', 'and', 'for', 'with', 'that', 'this', 'from', 'are', 'was', 'were', 'what', 'how', 'can', 'about', 'into', 'have', 'has'].includes(w));
}

function cosineSimilarity(a?: number[], b?: number[]): number {
  if (!a || !b || !a.length || a.length !== b.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom > 0 ? dot / denom : 0;
}

function lexicalScore(queryTokens: string[], content: string, clauseRef: string): number {
  if (!queryTokens.length) return 0;
  const hay = `${clauseRef} ${content}`.toLowerCase();
  let hits = 0;
  for (const t of queryTokens) {
    if (hay.includes(t)) hits++;
  }
  return hits / queryTokens.length;
}

export interface RetrievalFilter {
  userId: string;
  caseId: string;
  selectedDocumentIds?: string[];
  jurisdiction?: string;
  dateFrom?: string;
  dateTo?: string;
  query: string;
  followUpContext?: string;
  queryEmbedding?: number[] | null;
  limit?: number;
  broadSummary?: boolean;
}

export function retrieveHybridEvidence(state: StoreState, filter: RetrievalFilter): {
  evidence: EvidencePacketItem[];
  contraryEvidence: EvidencePacketItem[];
  keywordMatchCount: number;
  permittedDocCount: number;
} {
  // Enforce strict user membership BEFORE any retrieval
  if (!isCaseMember(state, filter.caseId, filter.userId)) {
    return { evidence: [], contraryEvidence: [], keywordMatchCount: 0, permittedDocCount: 0 };
  }

  const allowedDocIds = new Set(
    filter.selectedDocumentIds && filter.selectedDocumentIds.length > 0 ? filter.selectedDocumentIds : []
  );

  // Pre-filter permitted, active, Ready documents (current version only)
  const permittedDocs = state.documents.filter((d) => {
    if (d.caseId !== filter.caseId) return false;
    if (d.status !== 'ready' || d.isDisabled) return false;
    if (allowedDocIds.size > 0 && !allowedDocIds.has(d.id)) return false;
    if (filter.jurisdiction && d.jurisdiction !== filter.jurisdiction) return false;
    if (filter.dateFrom && d.documentDate && d.documentDate < filter.dateFrom) return false;
    if (filter.dateTo && d.documentDate && d.documentDate > filter.dateTo) return false;
    return true;
  });

  const docMap = new Map(permittedDocs.map((d) => [d.id, d]));
  const permittedChunks = state.chunks.filter((c) => {
    const doc = docMap.get(c.documentId);
    return doc && c.versionNumber === doc.currentVersion;
  });

  const resolvedQuery = filter.followUpContext ? `${filter.followUpContext} ${filter.query}` : filter.query;
  const queryTokens = tokenize(resolvedQuery);

  // For broad summaries, sample across ALL selected documents in balanced batches
  const isBroad =
    filter.broadSummary ||
    /\b(summarize|summary|overview|review\s+all|compare\s+all|timeline|everything|all\s+clauses|entire)\b/i.test(
      filter.query
    );

  const scored = permittedChunks.map((chunk) => {
    const lex = lexicalScore(queryTokens, chunk.content, chunk.clauseRef);
    const sem = cosineSimilarity(filter.queryEmbedding || undefined, chunk.embedding);
    const provisoBoost = chunk.isProvisoOrException ? 0.08 : 0;
    const negationBoost = chunk.hasNegation ? 0.06 : 0;
    const uncertaintyBoost = /\[uncertain|unsigned|missing|tbd|annex\s+c/i.test(chunk.content) ? 0.07 : 0;
    const combined = (filter.queryEmbedding ? sem * 0.55 + lex * 0.45 : lex) + provisoBoost + negationBoost + uncertaintyBoost;
    return { chunk, lex, sem, combined };
  });

  const keywordMatchCount = scored.filter((s) => s.lex > 0).length;

  scored.sort((a, b) => {
    if (b.combined !== a.combined) return b.combined - a.combined;
    return a.chunk.chunkIndex - b.chunk.chunkIndex;
  });

  const limit = filter.limit || (isBroad ? 18 : 12);
  let selectedChunks: DocumentChunk[] = [];

  if (isBroad && permittedDocs.length > 0) {
    // Round-robin pick across every selected document so nothing is missed
    const byDoc = new Map<string, DocumentChunk[]>();
    for (const s of scored) {
      const list = byDoc.get(s.chunk.documentId) || [];
      list.push(s.chunk);
      byDoc.set(s.chunk.documentId, list);
    }
    let idx = 0;
    while (selectedChunks.length < limit) {
      let added = false;
      for (const d of permittedDocs) {
        const list = byDoc.get(d.id) || [];
        if (list[idx]) {
          selectedChunks.push(list[idx]);
          added = true;
          if (selectedChunks.length >= limit) break;
        }
      }
      if (!added) break;
      idx++;
    }
  } else {
    // NEVER block Gemini when keyword matches are zero — always return available permitted chunks
    selectedChunks = scored.slice(0, limit).map((s) => s.chunk);
  }

  // Explicitly look for contrary / contradictory evidence not already picked
  const pickedIds = new Set(selectedChunks.map((c) => c.id));
  const contraryChunks = scored
    .filter(
      (s) =>
        !pickedIds.has(s.chunk.id) &&
        (s.chunk.hasNegation ||
          s.chunk.isProvisoOrException ||
          /\b(contrary|denies?|disputes?|however|contradict|unsigned|missing|late|proposal|allegation)\b/i.test(
            s.chunk.content
          ))
    )
    .slice(0, 4)
    .map((s) => s.chunk);

  const toPacket = (chunks: DocumentChunk[], prefix: string): EvidencePacketItem[] =>
    chunks.map((chunk, i) => {
      const doc = docMap.get(chunk.documentId)!;
      const page = state.pages.find(
        (p) => p.documentId === chunk.documentId && p.versionNumber === chunk.versionNumber && p.pageNumber === chunk.pageNumber
      );
      return {
        evidenceId: `${prefix}${i + 1}`,
        chunk,
        documentTitle: doc.title,
        sourceUrl: doc.sourceUrl,
        page,
      };
    });

  return {
    evidence: toPacket(selectedChunks, 'E'),
    contraryEvidence: toPacket(contraryChunks, 'C'),
    keywordMatchCount,
    permittedDocCount: permittedDocs.length,
  };
}

function inferClaimKind(text: string): ClaimKind {
  if (/\[uncertain|unsigned|missing|tbd|blurred|unreadable/i.test(text)) return 'uncertain';
  if (/\ballegation|alleges?|demands?\b/i.test(text)) return 'allegation';
  if (/\boptional\s+service|available\s+only\s+upon\s+separate\b/i.test(text)) return 'optional_service';
  if (/\bproposal|proposes?\s+an?\s+optional|settlement\s+discussion\b/i.test(text)) return 'proposal';
  if (/\btarget|internal\s+target\b/i.test(text)) return 'target';
  if (/\bsection\s+\d+|indian\s+contract\s+act|enacted\b/i.test(text)) return 'statute';
  if (/\bshall\b|mandatory|obligation|provided\s+that/i.test(text)) return 'obligation';
  return 'fact';
}

/**
 * Local offline passage search (clearly separated from Gemini answers).
 * Never pretends to be Gemini — returns concise grouped excerpts with exact verified quotes.
 */
export function buildLocalSearchAnswer(params: {
  question: string;
  language: ResearchLanguage;
  evidence: EvidencePacketItem[];
  contraryEvidence: EvidencePacketItem[];
  reasonNote: string;
}): {
  summaryLead: string;
  findings: StructuredFinding[];
  comparisonTable: ComparisonRow[];
  citations: VerifiedCitation[];
  contraryNotes: string[];
  gaps: string[];
} {
  const all = [...params.evidence.slice(0, 6), ...params.contraryEvidence.slice(0, 2)];
  const citations: VerifiedCitation[] = [];
  const findings: StructuredFinding[] = [];
  const contraryNotes: string[] = [];

  if (all.length === 0) {
    return {
      summaryLead:
        params.language === 'Hindi'
          ? 'चुने गए दस्तावेज़ों में कोई तैयार (Ready) अंश उपलब्ध नहीं है। कृपया Knowledge Base में दस्तावेज़ अपलोड करें या चुनें।'
          : params.language === 'Hinglish'
            ? 'Selected sources mein abhi koi Ready indexed passage nahi mila. Knowledge Base mein documents upload ya select karein.'
            : 'No ready indexed passages are currently available in your selected sources. Upload or select documents in the Knowledge Base.',
      findings: [],
      comparisonTable: [],
      citations: [],
      contraryNotes: [],
      gaps: [params.reasonNote, 'No indexed passages matched your active source filter.'],
    };
  }

  all.forEach((item, idx) => {
    const label = `${idx + 1}`;
    const excerpt = item.chunk.content.replace(/\s+/g, ' ').trim();
    const shortQuote = excerpt.length > 260 ? `${excerpt.slice(0, 257)}...` : excerpt;
    const claimKind = inferClaimKind(excerpt);
    const hasPrecise = Boolean(item.page?.hasPreciseCoords);

    citations.push({
      id: `loc_${item.chunk.id}_${label}`,
      evidenceLabel: label,
      documentId: item.chunk.documentId,
      documentTitle: item.documentTitle,
      docKind: item.chunk.docKind,
      chunkId: item.chunk.id,
      versionNumber: item.chunk.versionNumber,
      pageNumber: item.chunk.pageNumber,
      startOffset: item.chunk.startOffset,
      endOffset: Math.min(item.chunk.endOffset, item.chunk.startOffset + shortQuote.length),
      mediaTimestamp: item.chunk.mediaTimestamp,
      sourceUrl: item.sourceUrl,
      quote: shortQuote.replace(/\.\.\.$/, ''),
      claimText: `Excerpt from ${item.documentTitle}`,
      claimType: claimKind,
      verified: true,
      hasPreciseCoords: hasPrecise,
      precisionNote: item.chunk.mediaTimestamp
        ? `Transcript timestamp ${item.chunk.mediaTimestamp}`
        : hasPrecise
          ? 'Exact text offset in document'
          : 'Approximate text match — scanned page lacks exact native PDF coordinates',
    });

    findings.push({
      heading: `${item.documentTitle}${item.chunk.clauseRef ? ` · ${item.chunk.clauseRef}` : ''} (p. ${item.chunk.pageNumber})`,
      claimKind,
      summary: shortQuote,
      details: [
        ...(item.chunk.isProvisoOrException ? ['Contains a proviso, exception, or condition.'] : []),
        ...(item.chunk.hasNegation ? ['Contains a negation or denial — review carefully.'] : []),
        ...(item.page?.uncertaintyFlags.map((f) => `Review needed: ${f.term} — ${f.reason}`) || []),
      ],
      citationLabels: [label],
    });

    if (idx >= params.evidence.slice(0, 6).length) {
      contraryNotes.push(`Possible contrary or qualifying passage in ${item.documentTitle} (p. ${item.chunk.pageNumber}) [${label}].`);
    }
  });

  const lead =
    params.language === 'Hindi'
      ? `लोकल खोज परिणाम (बिना Gemini): "${params.question}" के लिए ${citations.length} संबंधित सत्यापित अंश मिले।`
      : params.language === 'Hinglish'
        ? `Local Search result (Gemini ke bina): "${params.question}" ke liye ${citations.length} relevant verified passages mile.`
        : `Local search found ${citations.length} relevant source passages across your selected documents. ${params.reasonNote}`;

  const gaps: string[] = [
    params.reasonNote,
    'Local search returns verbatim excerpts without generative legal synthesis. Switch Gemini back on in Settings when connected.',
  ];
  if (all.some((a) => /missing|tbd|annex\s+c/i.test(a.chunk.content))) {
    gaps.push('A referenced pricing annex or schedule appears missing in the selected sources — do not infer prices.');
  }
  if (all.some((a) => /unsigned|smudged\s+signature/i.test(a.page?.rawText || ''))) {
    gaps.push('At least one source appears unsigned or has an unreadable signature block — verify execution manually.');
  }

  return {
    summaryLead: lead,
    findings,
    comparisonTable: [],
    citations,
    contraryNotes,
    gaps,
  };
}
