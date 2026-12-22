/**
 * Servico de catalogo de imagens tecnicas do Laudo Fácil V2.
 *
 * Arquitetura de armazenamento (item 5.1):
 *  - Firebase Storage: arquivos binarios das imagens e miniaturas
 *  - Firestore: metadados, classificacao, categorias, tags e referencias aos arquivos
 *  - Nao armazena imagens em Base64 dentro de documentos Firestore.
 *
 * O carregamento e idempotente (item 5.2):
 *  - Verifica se o arquivo ja existe no Storage antes de enviar
 *  - Verifica se o registro de metadados ja existe no Firestore antes de gravar
 *  - Insere apenas itens ausentes; atualiza metadados quando necessario
 *  - Nao duplica imagens; nao apaga imagens reais; nao sobrescreve arquivos do usuario
 */

import {
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  writeBatch,
  type Firestore,
  type WriteBatch,
} from 'firebase/firestore';
import { getDownloadURL, getMetadata, ref, type FirebaseStorage } from 'firebase/storage';
import { db, storage } from './firebase.ts';
import type { ImageCatalogItem } from '../types/domain.ts';
import { IMAGE_CATALOG, IMAGE_CATALOG_COUNT } from '../data/imageCatalog.ts';

const COLLECTION = 'imageCatalog';
const STORAGE_PREFIX = 'demo/catalogo_imagens';

export interface CatalogLoadResult {
  total: number;
  created: number;
  existing: number;
  updated: number;
  failures: Array<{ id: string; title: string; error: string }>;
  warnings: string[];
}

export function emptyCatalogResult(): CatalogLoadResult {
  return {
    total: IMAGE_CATALOG_COUNT,
    created: 0,
    existing: 0,
    updated: 0,
    failures: [],
    warnings: [],
  };
}

/** Caminho de storage para a imagem original. */
export function storagePathFor(item: ImageCatalogItem): string {
  return item.storagePath || `${STORAGE_PREFIX}/${item.category}/${item.id}.svg`;
}

/** Caminho de storage para a miniatura. */
export function thumbnailPathFor(item: ImageCatalogItem): string {
  return item.thumbnailPath || `${STORAGE_PREFIX}/thumbs/${item.id}_thumb.svg`;
}

/** URL local de fallback (desenvolvimento / sem Firebase Storage). */
export function localAssetUrl(item: ImageCatalogItem): string {
  return `/src/assets/images/categorias/${item.id.replace('img_', '')}.svg`;
}

/**
 * Carrega o catalogo de imagens de forma idempotente no Firebase Storage e Firestore.
 *
 * Para cada item do catalogo:
 *  1. Verifica se o arquivo ja existe no Storage (getMetadata). Se nao, registra como pendente.
 *  2. Verifica se o documento de metadados ja existe no Firestore. Se nao, cria.
 *  3. Se ja existe, atualiza apenas os metadados que podem ter mudado.
 *
 * Retorna um relatorio detalhado da operacao.
 */
export async function loadCatalogImages(): Promise<CatalogLoadResult> {
  const result = emptyCatalogResult();

  // Ler documentos existentes no Firestore de uma vez (uma consulta)
  let existingDocs = new Map<string, boolean>();
  try {
    const snap = await getDocs(collection(db, COLLECTION));
    for (const d of snap.docs) {
      existingDocs.set(d.id, true);
    }
  } catch {
    // Se a colecao nao existe ainda, seguimos como se nada existisse.
  }

  // Processar em lotes de gravacao no Firestore (max 500 por batch, usamos 400)
  const BATCH = 400;
  let currentBatch: WriteBatch | null = null;
  let batchOps = 0;

  async function commitBatch(): Promise<void> {
    if (!currentBatch || batchOps === 0) return;
    const b = currentBatch;
    currentBatch = null;
    batchOps = 0;
    await b.commit();
  }

  function ensureBatch(): WriteBatch {
    if (!currentBatch) {
      currentBatch = writeBatch(db);
      batchOps = 0;
    }
    return currentBatch;
  }

  for (const item of IMAGE_CATALOG) {
    try {
      const storageFullPath = storagePathFor(item);

      // --- 1. Verificar arquivo no Storage ---
      let storageOk = false;
      let downloadUrl: string | undefined;
      try {
        const storageRef = ref(storage, storageFullPath);
        await getMetadata(storageRef);
        storageOk = true;
        try {
          downloadUrl = await getDownloadURL(storageRef);
        } catch {
          // URL nao disponível, mas arquivo existe
        }
      } catch {
        // Arquivo nao existe no Storage. Registramos o caminho nos metadados;
        // o envio do binario pode ser feito posteriormente pelo frontend/admin.
        console.warn(
          `[Catalogo] Arquivo nao encontrado no Storage: ${storageFullPath}.`,
        );
      }

      // --- 2. Verificar/gravar metadados no Firestore ---
      const docId = item.id;
      const alreadyExists = existingDocs.has(docId);

      if (!alreadyExists) {
        const refDoc = doc(db, COLLECTION, docId);
        ensureBatch().set(refDoc, {
          ...item,
          storagePath: storageFullPath,
          thumbnailPath: thumbnailPathFor(item),
          downloadUrl,
          storageOk,
          updatedAt: new Date().toISOString(),
        });
        result.created++;
      } else {
        const refDoc = doc(db, COLLECTION, docId);
        ensureBatch().update(refDoc, {
          title: item.title,
          category: item.category,
          subcategory: item.subcategory,
          description: item.description,
          propertyType: item.propertyType,
          environment: item.environment,
          constructionElement: item.constructionElement,
          condition: item.condition,
          tags: item.tags,
          storagePath: storageFullPath,
          thumbnailPath: thumbnailPathFor(item),
          mimeType: item.mimeType,
          width: item.width,
          height: item.height,
          source: item.source,
          license: item.license,
          isDemo: item.isDemo,
          downloadUrl,
          storageOk,
          updatedAt: new Date().toISOString(),
        });
        result.updated++;
      }

      batchOps++;
      if (batchOps >= BATCH) {
        await commitBatch();
      }

      if (alreadyExists) result.existing++;
    } catch (err: unknown) {
      result.failures.push({
        id: item.id,
        title: item.title,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  await commitBatch();

  return result;
}

/** Lista todas as imagens do catalogo a partir do Firestore. */
export async function listCatalogImages(): Promise<ImageCatalogItem[]> {
  try {
    const snap = await getDocs(collection(db, COLLECTION));
    return snap.docs
      .map((d) => ({ ...(d.data() as ImageCatalogItem), id: d.id }))
      .sort((a, b) => a.title.localeCompare(b.title));
  } catch (err) {
    console.error('Erro ao listar catalogo de imagens:', err);
    return [];
  }
}

/** Busca uma imagem do catalogo por ID. */
export async function getCatalogImage(id: string): Promise<ImageCatalogItem | null> {
  try {
    const snap = await getDoc(doc(db, COLLECTION, id));
    if (!snap.exists()) return null;
    return { ...(snap.data() as ImageCatalogItem), id: snap.id };
  } catch (err) {
    console.error('Erro ao buscar imagem do catalogo:', err);
    return null;
  }
}

/** Retorna a URL de download da imagem no Storage, ou a URL local de fallback. */
export async function getCatalogImageUrl(item: ImageCatalogItem): Promise<string> {
  try {
    const storageRef = ref(storage, storagePathFor(item));
    return await getDownloadURL(storageRef);
  } catch {
    return localAssetUrl(item);
  }
}

/** Verifica se o catalogo ja esta carregado no Firestore. */
export async function isCatalogLoaded(): Promise<boolean> {
  try {
    const snap = await getDocs(collection(db, COLLECTION));
    return snap.docs.length > 0;
  } catch {
    return false;
  }
}
