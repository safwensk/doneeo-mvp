import { api } from './api';

export const jobPhotoLimit = 3;
export const jobPhotoMaxBytes = 2 * 1024 * 1024;

export type JobPhotoContext = { taskId?: string; questionId?: string };
export type JobPhotoPurpose = 'access' | 'appliance' | 'appliance-model' | 'appliance-hookup' | 'damage' | 'fixture' | 'general';

export type JobPhotoAnalysis = {
  observation: string;
  suggestedAnswer: string;
  needsConfirmation: string;
  questionId: string | null;
};

export type JobPhoto = {
  id: string;
  fileName: string;
  contentType: string;
  sizeBytes: number;
  width: number;
  height: number;
  taskId: string | null;
  questionId: string | null;
  createdAt: string;
  analysis?: JobPhotoAnalysis | null;
};

function photoPath(caseId: string, id?: string) {
  const file = id ? `/${encodeURIComponent(id)}` : '';
  return `/api/customer/workspace/photos${file}?caseId=${encodeURIComponent(caseId)}`;
}

export const jobPhotoUrl = (caseId: string, id: string) => photoPath(caseId, id);

export async function listJobPhotos(caseId: string) {
  const { photos } = await api<{ photos: JobPhoto[] }>(photoPath(caseId));
  return photos;
}

export async function uploadJobPhoto(caseId: string, file: File, context: JobPhotoContext) {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Doneeo could not read this photo.'));
    reader.readAsDataURL(file);
  });
  return api<JobPhoto>(photoPath(caseId), { dataUrl, fileName: file.name, ...context });
}

export async function removeJobPhoto(caseId: string, id: string) {
  await api<null>(photoPath(caseId, id), undefined, 'DELETE');
}

export function analyzeJobPhoto(caseId: string, id: string, purpose: JobPhotoPurpose, questionId?: string) {
  return api<JobPhotoAnalysis>(`/api/customer/workspace/photos/${encodeURIComponent(id)}/analyze?caseId=${encodeURIComponent(caseId)}`, { purpose, questionId });
}
