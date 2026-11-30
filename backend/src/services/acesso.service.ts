import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import { hash } from "@node-rs/argon2";
import type { AppConfig } from "../config.js";
import { AppError } from "../lib/errors.js";
import { IDS_PAGINA, PAGINAS } from "../lib/paginas.js";
import { many, one } from "../repositories/sql.js";

type UsuarioAcesso = {
  id: string;
  nome: string;
  email: string;
  ativo: boolean;
  admin: boolean;
  paginas: string[];
};

export class AcessoService {
  constructor(private readonly db: Pool, private readonly config: AppConfig) {}

  async daSessao(sub: string, email: string) {
    if (sub === "bootstrap-admin" || email.toLowerCase() === this.config.ADMIN_EMAIL.toLowerCase()) {
      return { admin: true, paginas: PAGINAS.map((pagina) => pagina.id), ativo: true };
    }
    const usuario = await one<{ id: string; ativo: boolean; admin: boolean }>(this.db, `
      SELECT id, ativo, admin FROM dna_work.app_usuario WHERE id = $1
    `, [sub]);
    if (!usuario || !usuario.ativo) return { admin: false, paginas: [] as string[], ativo: false };
    if (usuario.admin) return { admin: true, paginas: PAGINAS.map((pagina) => pagina.id), ativo: true };
    const paginas = await many<{ pagina: string }>(this.db, `
      SELECT pagina FROM dna_work.app_usuario_pagina WHERE id_usuario = $1
    `, [usuario.id]);
    return { admin: false, paginas: paginas.map((linha) => linha.pagina), ativo: true };
  }

  async listar() {
    const usuarios = await many<UsuarioAcesso>(this.db, `
      SELECT u.id, u.nome, u.email, u.ativo, u.admin,
             coalesce(array_agg(p.pagina) FILTER (WHERE p.pagina IS NOT NULL), '{}') AS paginas
      FROM dna_work.app_usuario u
      LEFT JOIN dna_work.app_usuario_pagina p ON p.id_usuario = u.id
      GROUP BY u.id
      ORDER BY u.admin DESC, u.ativo DESC, u.nome
    `);
    const marcados = usuarios.map((usuario) => ({
      ...usuario,
      paginas: comoLista(usuario.paginas),
      admin: usuario.admin || usuario.email.toLowerCase() === this.config.ADMIN_EMAIL.toLowerCase(),
      // Administrador do ambiente (ADMIN_EMAIL): não pode ser rebaixado nem apagado pela tela.
      protegido: usuario.email.toLowerCase() === this.config.ADMIN_EMAIL.toLowerCase(),
    }));
    return {
      total: marcados.length,
      com_acesso: marcados.filter((usuario) => usuario.ativo).length,
      sem_acesso: marcados.filter((usuario) => !usuario.ativo).length,
      paginas: PAGINAS,
      usuarios: marcados,
    };
  }

  /** Cria o usuário com senha e páginas. O e-mail é único sem diferenciar maiúsculas. */
  async criar(input: { nome: string; email: string; senha: string; paginas: string[] }) {
    const email = input.email.trim().toLowerCase();
    if (email === this.config.ADMIN_EMAIL.toLowerCase()) throw new AppError(409, "EMAIL_EM_USO", "Esse e-mail já é do administrador.");
    const existente = await one<{ id: string }>(this.db, "SELECT id FROM dna_work.app_usuario WHERE lower(email) = $1", [email]);
    if (existente) throw new AppError(409, "EMAIL_EM_USO", "Já existe um usuário com esse e-mail.");
    const id = randomUUID();
    const paginas = [...new Set(input.paginas.filter((pagina) => IDS_PAGINA.has(pagina)))];
    const senhaHash = await hash(input.senha.trim());
    const client = await this.db.connect();
    try {
      await client.query("BEGIN");
      await client.query(
        "INSERT INTO dna_work.app_usuario (id, nome, email, senha_hash, ativo, admin) VALUES ($1, $2, $3, $4, true, false)",
        [id, input.nome.trim(), email, senhaHash],
      );
      for (const pagina of paginas) {
        await client.query("INSERT INTO dna_work.app_usuario_pagina (id_usuario, pagina) VALUES ($1, $2)", [id, pagina]);
      }
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
    return { ...(await this.listar()), criado: id };
  }

  /** Apaga o usuário e as páginas dele. O administrador e quem está logado não podem ser apagados. */
  async apagar(id: string, quemPede: { sub: string; email: string }) {
    const usuario = await one<{ id: string; email: string; admin: boolean }>(this.db, `
      SELECT id, email, admin FROM dna_work.app_usuario WHERE id = $1
    `, [id]);
    if (!usuario) throw new AppError(404, "USUARIO_NAO_ENCONTRADO", "Usuário não encontrado.");
    if (usuario.admin || usuario.email.toLowerCase() === this.config.ADMIN_EMAIL.toLowerCase()) {
      throw new AppError(409, "ADMIN_PROTEGIDO", "O administrador não pode ser apagado.");
    }
    if (usuario.id === quemPede.sub || usuario.email.toLowerCase() === quemPede.email.toLowerCase()) {
      throw new AppError(409, "PROPRIO_USUARIO", "Você não pode apagar o seu próprio usuário.");
    }
    const client = await this.db.connect();
    try {
      await client.query("BEGIN");
      await client.query("DELETE FROM dna_work.app_usuario_pagina WHERE id_usuario = $1", [id]);
      await client.query("DELETE FROM dna_work.app_usuario WHERE id = $1", [id]);
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
    return this.listar();
  }

  /**
   * Salva acesso, senha e perfil. `admin` promove ou rebaixa (o administrador do ambiente é protegido; ninguém tira o próprio admin).
   * Administrador usa todas as páginas; as páginas marcadas ficam guardadas para se um dia voltar a ser usuário comum.
   */
  async salvar(id: string, input: { ativo: boolean; paginas: string[]; senha?: string; admin?: boolean }, quemPede?: { sub: string; email: string }) {
    const usuario = await one<{ id: string; email: string; admin: boolean }>(this.db, `
      SELECT id, email, admin FROM dna_work.app_usuario WHERE id = $1
    `, [id]);
    if (!usuario) throw new AppError(404, "USUARIO_NAO_ENCONTRADO", "Usuário não encontrado.");
    const protegido = usuario.email.toLowerCase() === this.config.ADMIN_EMAIL.toLowerCase();
    const senha = input.senha?.trim();
    if (senha && senha.length < 8) throw new AppError(422, "SENHA_CURTA", "A senha precisa ter pelo menos 8 caracteres.");
    const senhaHash = senha ? await hash(senha) : null;
    if (protegido) {
      if (input.admin === false) throw new AppError(409, "ADMIN_PROTEGIDO", "O administrador do ambiente não pode ser rebaixado.");
      if (!senhaHash) throw new AppError(409, "ADMIN_PROTEGIDO", "O administrador mantém acesso a todas as páginas.");
      await this.db.query("UPDATE dna_work.app_usuario SET senha_hash = $2 WHERE id = $1", [id, senhaHash]);
      return this.listar();
    }
    const admin = input.admin ?? usuario.admin;
    const ehOProprio = quemPede && (usuario.id === quemPede.sub || usuario.email.toLowerCase() === quemPede.email.toLowerCase());
    if (usuario.admin && !admin && ehOProprio) {
      throw new AppError(409, "PROPRIO_ADMIN", "Você não pode tirar o seu próprio acesso de administrador.");
    }
    const paginas = [...new Set(input.paginas.filter((pagina) => IDS_PAGINA.has(pagina)))];
    const client = await this.db.connect();
    try {
      await client.query("BEGIN");
      await client.query(
        "UPDATE dna_work.app_usuario SET ativo = $2, admin = $3, senha_hash = COALESCE($4, senha_hash) WHERE id = $1",
        [id, admin ? true : input.ativo, admin, senhaHash],
      );
      if (!admin) {
        await client.query("DELETE FROM dna_work.app_usuario_pagina WHERE id_usuario = $1", [id]);
        for (const pagina of paginas) {
          await client.query("INSERT INTO dna_work.app_usuario_pagina (id_usuario, pagina) VALUES ($1, $2)", [id, pagina]);
        }
      }
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
    return this.listar();
  }
}

function comoLista(valor: string[] | string | null) {
  if (Array.isArray(valor)) return valor;
  if (!valor || valor === "{}") return [];
  return valor.replace(/^\{|\}$/g, "").split(",").map((item) => item.trim()).filter(Boolean);
}
