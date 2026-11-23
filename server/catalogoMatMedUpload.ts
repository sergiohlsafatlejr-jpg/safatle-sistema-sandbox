import { Router, type Request, type Response } from "express";
import multer from "multer";
import { nanoid } from "nanoid";
import { mkdirSync } from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path, { extname } from "node:path";
import type { CatalogoFonte, CatalogoTipoItem } from "../drizzle/schema";
import { sdk } from "./_core/sdk";
import { importarCatalogoBrasindiceSimproDeArquivo } from "./catalogoBrasindiceSimproService";
import { validarDataReferenciaIso } from "./contratosPrecoAplicavel";
import { getDb, verificarPermissaoEstabelecimento } from "./db";

const catalogoUploadDir = path.join(os.tmpdir(), "portal-safatle-catalogo-matmed");
mkdirSync(catalogoUploadDir, { recursive: true });

const EXTENSOES_PERMITIDAS = new Set([
  ".zip",
  ".dbf",
  ".txt",
  ".csv",
  ".xlsx",
  ".xls",
  ".ods",
  ".xml",
]);

function sanitizarNomeArquivo(name: string): string {
  return path.basename(name || "catalogo").replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 180);
}

const uploadCatalogo = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, catalogoUploadDir),
    filename: (_req, file, cb) =>
      cb(null, `${Date.now()}-${nanoid(10)}-${sanitizarNomeArquivo(file.originalname)}`),
  }),
  limits: {
    fileSize: 250 * 1024 * 1024, // 250 MB (cobre DBF completo da Simpro descompactado ou ZIP)
    files: 1,
  },
  fileFilter: (_req, file, cb) => {
    const ext = extname(file.originalname || "").toLowerCase();
    if (!EXTENSOES_PERMITIDAS.has(ext)) {
      cb(
        new Error(
          `Formato ${ext || "desconhecido"} não suportado. Envie .zip, .dbf, .txt, .csv, .xlsx, .xls ou .xml.`,
        ),
      );
      return;
    }
    cb(null, true);
  },
});

export const catalogoMatMedUploadRouter = Router();

catalogoMatMedUploadRouter.post(
  "/api/catalogo-matmed/upload",
  (req, res, next) => {
    uploadCatalogo.single("file")(req, res, (err) => {
      if (err) {
        res.status(400).json({
          error: err instanceof Error ? err.message : "Falha no upload do arquivo de catálogo.",
        });
        return;
      }
      next();
    });
  },
  async (req: Request, res: Response) => {
    const file = req.file;
    try {
      const user = await sdk.authenticateRequest(req);
      if (!user) {
        res.status(401).json({ error: "Não autenticado." });
        return;
      }
      if (!file) {
        res.status(400).json({ error: "Selecione um arquivo (.txt, .dbf, .zip, .csv ou .xlsx)." });
        return;
      }

      const fonteRaw = String(req.body?.fonte ?? "").trim().toLowerCase();
      if (!["brasindice", "simpro", "tnumm"].includes(fonteRaw)) {
        res.status(400).json({ error: "Fonte inválida. Informe brasindice, simpro ou tnumm." });
        return;
      }
      const fonte = fonteRaw as CatalogoFonte;

      const edicao = String(req.body?.edicao ?? "").trim().slice(0, 40);
      if (!edicao) {
        res.status(400).json({ error: "Informe o número ou competência da edição." });
        return;
      }

      const vigenciaInicio = String(req.body?.vigenciaInicio ?? "").trim();
      const vigenciaFimRaw = String(req.body?.vigenciaFim ?? "").trim();
      try {
        validarDataReferenciaIso(vigenciaInicio);
        if (vigenciaFimRaw) validarDataReferenciaIso(vigenciaFimRaw);
      } catch (err) {
        res.status(400).json({
          error: err instanceof Error ? err.message : "Data de vigência inválida.",
        });
        return;
      }

      const estabRaw = String(req.body?.estabelecimentoId ?? "").trim();
      const estabelecimentoId =
        estabRaw && estabRaw !== "null" && Number(estabRaw) > 0 ? Number(estabRaw) : null;

      if (estabelecimentoId === null) {
        if (user.role !== "admin") {
          res.status(403).json({
            error: "Apenas administradores podem atualizar a Base Global Safatle.",
          });
          return;
        }
      } else if (user.role !== "admin") {
        const ok = await verificarPermissaoEstabelecimento(user.id, estabelecimentoId, "editar");
        if (!ok) {
          res.status(403).json({
            error: "Sem permissão neste estabelecimento para importar catálogo.",
          });
          return;
        }
      }

      const ufRaw = String(req.body?.uf ?? "").trim().toUpperCase() || null;
      const icmsRaw = String(req.body?.aliquotaIcms ?? "").trim();
      const aliquotaIcms =
        icmsRaw && Number.isFinite(Number(icmsRaw.replace(",", ".")))
          ? Number(icmsRaw.replace(",", "."))
          : null;

      const tipoRaw = String(req.body?.tipoItemPadrao ?? "").trim().toLowerCase();
      const tipoItemPadrao: CatalogoTipoItem | undefined = [
        "medicamento",
        "material",
        "dieta",
        "gas",
        "outros",
      ].includes(tipoRaw)
        ? (tipoRaw as CatalogoTipoItem)
        : undefined;

      const db = await getDb();
      if (!db) {
        res.status(500).json({ error: "Banco de dados indisponível." });
        return;
      }

      const resultado = await importarCatalogoBrasindiceSimproDeArquivo(db, {
        filePath: file.path,
        nomeArquivoOriginal: file.originalname,
        estabelecimentoId,
        fonte,
        uf: ufRaw,
        aliquotaIcms,
        edicao,
        vigenciaInicio,
        vigenciaFim: vigenciaFimRaw || null,
        tipoItemPadrao,
        importadoPorId: user.id,
        importadoPorNome: user.name ?? user.email ?? undefined,
        autorizarGlobalAdmin: estabelecimentoId === null && user.role === "admin",
      });

      res.status(200).json(resultado);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : "Erro ao importar arquivo de catálogo.",
      });
    } finally {
      if (file?.path) {
        await fsp.rm(file.path, { force: true }).catch(() => undefined);
      }
    }
  },
);
