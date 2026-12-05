/**
 * --------------------------------------------------------
 * Module: Document
 * Feature: Document Remote API Client
 * Description:
 * API service module for communicating document models, version history,
 * and metadata updates to the remote server backend endpoints.
 * --------------------------------------------------------
 */

import { env } from '@/app/config/env';
import { getAuthHeaders } from '@/shared/api/axios';
import type { DocumentDTO, CreateDocumentPayload, UpdateDocumentPayload } from '../types';

<<<<<<< HEAD
const API_BASE_URL = `${env.apiUrl}/api/v1/documents`;
=======
const API_ORIGIN = (
  import.meta.env?.VITE_API_URL ||
  'https://coeditorai.onrender.com'
).replace(/\/+$/, '');
const API_BASE_URL = `${API_ORIGIN}/api/v1/documents`;
>>>>>>> e25f60d086a4dac87afa6454fa7e269bfcc999a5

export const documentApi = {
  async fetchDocuments(): Promise<DocumentDTO[]> {
    try {
      const response = await fetch(API_BASE_URL, {
        headers: getAuthHeaders(),
      });
      if (!response.ok) return [];
      return await response.json();
    } catch {
      return [];
    }
  },

  async fetchDocumentById(id: string): Promise<DocumentDTO | null> {
    try {
      const response = await fetch(`${API_BASE_URL}/${id}`, {
        headers: getAuthHeaders(),
      });
      if (!response.ok) return null;
      return await response.json();
    } catch {
      return null;
    }
  },

  async createDocument(payload: CreateDocumentPayload): Promise<DocumentDTO> {
    try {
      const response = await fetch(API_BASE_URL, {
        method: 'POST',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(payload),
      });
      if (!response.ok) throw new Error(`Failed to create document`);
      return await response.json();
    } catch {
      return {
        document_id: `doc-${Date.now()}`,
        doc_title: payload.title,
        raw_content: payload.content,
        author_name: payload.author,
        ver: '1.0.0',
        status_code: 'DRAFT',
        pages: 1,
        words: 0,
        created_timestamp: new Date().toISOString(),
        updated_timestamp: new Date().toISOString(),
      };
    }
  },

  async updateDocument(id: string, payload: UpdateDocumentPayload): Promise<DocumentDTO> {
    try {
      const response = await fetch(`${API_BASE_URL}/${id}`, {
        method: 'PATCH',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(payload),
      });
      if (!response.ok) throw new Error(`Failed to update document`);
      return await response.json();
    } catch {
      return {
        document_id: id,
        doc_title: payload.title || 'New Document',
        raw_content: payload.content || '',
        author_name: 'Author',
        ver: '1.0.0',
        status_code: payload.status || 'DRAFT',
        pages: 1,
        words: 0,
        created_timestamp: new Date().toISOString(),
        updated_timestamp: new Date().toISOString(),
      };
    }
  },

  async deleteDocument(id: string): Promise<void> {
    try {
      await fetch(`${API_BASE_URL}/${id}`, {
        method: 'DELETE',
        headers: getAuthHeaders(),
      });
    } catch {
      // noop
    }
  },
};
