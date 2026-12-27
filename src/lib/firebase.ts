import { initializeApp } from 'firebase/app';
import { GoogleAuthProvider, getAuth } from 'firebase/auth';
import {
  deleteDoc,
  doc,
  getDocFromServer,
  getFirestore,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import type { CaseRecord, CustomTemplate, ResearchLanguage, ResearchMode, SafeUser } from '../types';

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export const FIREBASE_PROJECT_ID = firebaseConfig.projectId;
export const FIREBASE_DATABASE_ID = firebaseConfig.firestoreDatabaseId;

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(error: unknown, operationType: OperationType, path: string | null): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export async function testConnection(): Promise<void> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

function sanitizeId(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120) || 'item';
}

export async function syncUserProfileToFirestore(user: SafeUser): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid || !auth.currentUser?.emailVerified) return;
  const path = `users/${uid}`;
  try {
    await setDoc(
      doc(db, 'users', uid),
      {
        uid,
        email: (user.email || auth.currentUser.email || '').slice(0, 180),
        fullName: (user.fullName || 'Researcher').slice(0, 120),
        role: user.role === 'admin' ? 'researcher' : user.role,
        preferredLanguage: user.preferredLanguage || 'English',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      },
      { merge: false }
    );
  } catch {
    // If profile already exists, update allowed mutable fields safely
    try {
      await updateDoc(doc(db, 'users', uid), {
        fullName: (user.fullName || 'Researcher').slice(0, 120),
        preferredLanguage: user.preferredLanguage || 'English',
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, path);
    }
  }
}

export async function syncSettingsToFirestore(settings: {
  selectedGeminiModel: string;
  useLocalSearchOnly: boolean;
  preferredLanguage: ResearchLanguage;
}): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid || !auth.currentUser?.emailVerified) return;
  const ref = doc(db, 'users', uid, 'settings', 'workspace');
  const path = `users/${uid}/settings/workspace`;
  try {
    await setDoc(ref, {
      ownerId: uid,
      selectedGeminiModel: settings.selectedGeminiModel,
      useLocalSearchOnly: settings.useLocalSearchOnly,
      preferredLanguage: settings.preferredLanguage,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function syncCaseToFirestore(caseRec: CaseRecord): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid || !auth.currentUser?.emailVerified) return;
  const safeCaseId = sanitizeId(caseRec.id);
  const path = `cases/${safeCaseId}`;
  try {
    await setDoc(doc(db, 'cases', safeCaseId), {
      ownerId: uid,
      title: caseRec.title.slice(0, 160),
      referenceCode: (caseRec.referenceCode || '').slice(0, 60),
      jurisdiction: (caseRec.jurisdiction || 'India — Central').slice(0, 100),
      courtOrForum: (caseRec.courtOrForum || '').slice(0, 120),
      caseType: (caseRec.caseType || 'Commercial').slice(0, 80),
      description: (caseRec.description || '').slice(0, 1000),
      isSample: Boolean(caseRec.isSample),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function deleteCaseInFirestore(caseId: string): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid || !auth.currentUser?.emailVerified) return;
  const safeCaseId = sanitizeId(caseId);
  try {
    await deleteDoc(doc(db, 'cases', safeCaseId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `cases/${safeCaseId}`);
  }
}

export async function syncSavedAnswerToFirestore(params: {
  caseId: string;
  answerId: string;
  title: string;
  content: string;
  citationCount: number;
}): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid || !auth.currentUser?.emailVerified) return;
  const safeCaseId = sanitizeId(params.caseId);
  const safeAnswerId = sanitizeId(params.answerId);
  const path = `cases/${safeCaseId}/savedAnswers/${safeAnswerId}`;
  try {
    await setDoc(doc(db, 'cases', safeCaseId, 'savedAnswers', safeAnswerId), {
      ownerId: uid,
      caseId: safeCaseId,
      title: params.title.slice(0, 160),
      content: params.content.slice(0, 20000),
      citationCount: Math.max(0, Math.min(500, params.citationCount)),
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function syncTemplateToFirestore(tpl: CustomTemplate): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid || !auth.currentUser?.emailVerified) return;
  const safeId = sanitizeId(tpl.id);
  const path = `users/${uid}/templates/${safeId}`;
  try {
    await setDoc(doc(db, 'users', uid, 'templates', safeId), {
      ownerId: uid,
      name: tpl.name.slice(0, 100),
      description: (tpl.description || '').slice(0, 300),
      instructions: tpl.instructions.slice(0, 2000),
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function syncReportToFirestore(params: {
  caseId: string;
  reportId: string;
  title: string;
  reportType: ResearchMode;
  contentMarkdown: string;
}): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid || !auth.currentUser?.emailVerified) return;
  const safeCaseId = sanitizeId(params.caseId);
  const safeReportId = sanitizeId(params.reportId);
  const path = `cases/${safeCaseId}/reports/${safeReportId}`;
  try {
    await setDoc(doc(db, 'cases', safeCaseId, 'reports', safeReportId), {
      ownerId: uid,
      caseId: safeCaseId,
      title: params.title.slice(0, 160),
      reportType: params.reportType,
      contentMarkdown: params.contentMarkdown.slice(0, 50000),
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}
