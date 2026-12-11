import { useState } from "react";
import { trpc } from "@/lib/trpc";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { toast } from "sonner";
import { Layers, Plus, ListTree, Trash2 } from "lucide-react";

const hojeIso = () => new Date().toISOString().slice(0, 10);

export function EdicoesTabelaPrecoSection({
  estabelecimentoId,
}: {
  estabelecimentoId?: number;
}) {
  const utils = trpc.useUtils();
  const [nome, setNome] = useState("");
  const [tipo, setTipo] = useState<"procedimentos" | "diarias" | "taxas" | "mat_med">("procedimentos");
  const [fonte, setFonte] = useState<"cbhpm" | "amb" | "tuss" | "tabela_propria">("tabela_propria");
  const [versao, setVersao] = useState("");
  const [vigenciaInicio, setVigenciaInicio] = useState(hojeIso());
  const [escopo, setEscopo] = useState<"global" | "estabelecimento">(
    estabelecimentoId && estabelecimentoId > 0 ? "estabelecimento" : "global"
  );

  const [edicaoAbertaId, setEdicaoAbertaId] = useState<number | null>(null);
  const [edicaoAbertaNome, setEdicaoAbertaNome] = useState("");
  const [itemCodigo, setItemCodigo] = useState("");
  const [itemNome, setItemNome] = useState("");
  const [itemGrupo, setItemGrupo] = useState("");
  const [itemValor, setItemValor] = useState("");

  const edicoesQuery = trpc.convenioArquitetura.listarEdicoesTabela.useQuery({
    estabelecimentoId: estabelecimentoId && estabelecimentoId > 0 ? estabelecimentoId : undefined,
  });

  const itensQuery = trpc.convenioArquitetura.listarItensEdicao.useQuery(
    { edicaoTabelaId: edicaoAbertaId ?? 0, limite: 200 },
    { enabled: edicaoAbertaId !== null && edicaoAbertaId > 0 }
  );

  const salvarEdicaoMut = trpc.convenioArquitetura.salvarEdicaoTabela.useMutation({
    onSuccess: () => {
      toast.success("Edição de tabela cadastrada no catálogo reutilizável.");
      setNome("");
      setVersao("");
      utils.convenioArquitetura.listarEdicoesTabela.invalidate();
    },
    onError: err => toast.error(err.message),
  });

  const adicionarItemMut = trpc.convenioArquitetura.adicionarItensEdicao.useMutation({
    onSuccess: () => {
      toast.success("Item adicionado à edição.");
      setItemCodigo("");
      setItemNome("");
      setItemGrupo("");
      setItemValor("");
      utils.convenioArquitetura.listarItensEdicao.invalidate();
      utils.convenioArquitetura.listarEdicoesTabela.invalidate();
    },
    onError: err => toast.error(err.message),
  });

  const desativarItemMut = trpc.convenioArquitetura.desativarItemEdicao.useMutation({
    onSuccess: () => {
      toast.success("Item removido da edição.");
      utils.convenioArquitetura.listarItensEdicao.invalidate();
      utils.convenioArquitetura.listarEdicoesTabela.invalidate();
    },
    onError: err => toast.error(err.message),
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <Layers className="h-5 w-5 text-primary" />
          Catálogo de Edições de Tabelas de Preço (Reutilizáveis — Modelo Tasy)
        </CardTitle>
        <CardDescription>
          Cadastre uma edição de tabela uma única vez (CBHPM, AMB, TUSS ou Tabela Própria) e vincule a múltiplos convênios no Hub do Convênio com fatores e ajustes próprios.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid grid-cols-1 md:grid-cols-6 gap-3 items-end">
          <div className="md:col-span-2 space-y-1">
            <Label>Nome da Edição</Label>
            <Input
              value={nome}
              onChange={e => setNome(e.target.value)}
              placeholder="Ex: CBHPM 2022 Plena ou Diárias Próprias 2026"
            />
          </div>
          <div className="space-y-1">
            <Label>Tipo</Label>
            <Select value={tipo} onValueChange={v => setTipo(v as typeof tipo)}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="procedimentos">Procedimentos</SelectItem>
                <SelectItem value="diarias">Diárias</SelectItem>
                <SelectItem value="taxas">Taxas</SelectItem>
                <SelectItem value="mat_med">Mat/Med</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <Label>Fonte</Label>
            <Select value={fonte} onValueChange={v => setFonte(v as typeof fonte)}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="tabela_propria">Tabela Própria</SelectItem>
                <SelectItem value="cbhpm">CBHPM</SelectItem>
                <SelectItem value="amb">AMB</SelectItem>
                <SelectItem value="tuss">TUSS</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <Label>Vigência</Label>
            <Input type="date" value={vigenciaInicio} onChange={e => setVigenciaInicio(e.target.value)} />
          </div>
          <div className="space-y-1">
            <Label>Escopo</Label>
            <Select value={escopo} onValueChange={v => setEscopo(v as "global" | "estabelecimento")}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="global">Global (Todos Hospitais)</SelectItem>
                {estabelecimentoId && estabelecimentoId > 0 && (
                  <SelectItem value="estabelecimento">Somente este Hospital</SelectItem>
                )}
              </SelectContent>
            </Select>
          </div>
          <div className="md:col-span-6 flex justify-end">
            <Button
              disabled={!nome.trim() || salvarEdicaoMut.isPending}
              onClick={() =>
                salvarEdicaoMut.mutate({
                  estabelecimentoId:
                    escopo === "estabelecimento" && estabelecimentoId && estabelecimentoId > 0
                      ? estabelecimentoId
                      : null,
                  nome: nome.trim(),
                  tipo,
                  fonte,
                  versao: versao.trim() || null,
                  vigenciaInicio,
                  ativo: "sim",
                })
              }
            >
              <Plus className="h-4 w-4 mr-1" /> Criar Edição Reutilizável
            </Button>
          </div>
        </div>

        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Edição</TableHead>
              <TableHead>Tipo / Fonte</TableHead>
              <TableHead>Escopo</TableHead>
              <TableHead>Vigência</TableHead>
              <TableHead>Itens</TableHead>
              <TableHead>Convênios Vinculados</TableHead>
              <TableHead className="text-right">Ações</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {(edicoesQuery.data ?? []).length === 0 ? (
              <TableRow>
                <TableCell colSpan={7} className="text-center text-muted-foreground py-6">
                  Nenhuma edição reutilizável cadastrada ainda.
                </TableCell>
              </TableRow>
            ) : (
              (edicoesQuery.data ?? []).map(ed => (
                <TableRow key={ed.id}>
                  <TableCell className="font-medium">{ed.nome}</TableCell>
                  <TableCell className="text-xs uppercase">
                    {ed.tipo} • {ed.fonte}
                  </TableCell>
                  <TableCell>
                    <Badge variant={ed.estabelecimentoId ? "secondary" : "default"}>
                      {ed.estabelecimentoId ? `Hospital #${ed.estabelecimentoId}` : "Global"}
                    </Badge>
                  </TableCell>
                  <TableCell className="text-xs">{ed.vigenciaInicio}</TableCell>
                  <TableCell>{ed.totalItens}</TableCell>
                  <TableCell>
                    <Badge variant="outline">{ed.totalVinculosConvenios} vínculo(s)</Badge>
                  </TableCell>
                  <TableCell className="text-right">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setEdicaoAbertaId(ed.id);
                        setEdicaoAbertaNome(ed.nome);
                      }}
                    >
                      <ListTree className="h-3.5 w-3.5 mr-1" /> Gerenciar Itens
                    </Button>
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </CardContent>

      <Dialog open={edicaoAbertaId !== null} onOpenChange={open => !open && setEdicaoAbertaId(null)}>
        <DialogContent className="w-[95vw] max-w-[1080px] sm:max-w-[1080px] max-h-[90vh] overflow-y-auto p-6">
          <DialogHeader>
            <DialogTitle>Itens da Edição — {edicaoAbertaNome}</DialogTitle>
            <DialogDescription>
              Adicione códigos e valores base. Os fatores/ajustes por convênio são aplicados no vínculo do Hub do Convênio.
            </DialogDescription>
          </DialogHeader>

          <div className="grid grid-cols-1 md:grid-cols-5 gap-2 items-end">
            <div className="space-y-1">
              <Label>Código</Label>
              <Input value={itemCodigo} onChange={e => setItemCodigo(e.target.value)} placeholder="30101018" />
            </div>
            <div className="md:col-span-2 space-y-1">
              <Label>Descrição</Label>
              <Input value={itemNome} onChange={e => setItemNome(e.target.value)} placeholder="Descrição do item" />
            </div>
            <div className="space-y-1">
              <Label>Grupo / Especialidade</Label>
              <Input value={itemGrupo} onChange={e => setItemGrupo(e.target.value)} placeholder="Ex: Cardiologia" />
            </div>
            <div className="space-y-1">
              <Label>Valor Base (R$)</Label>
              <Input type="number" step="0.01" value={itemValor} onChange={e => setItemValor(e.target.value)} placeholder="120.00" />
            </div>
            <div className="md:col-span-5 flex justify-end">
              <Button
                disabled={!itemCodigo.trim() || !itemNome.trim() || !itemValor || adicionarItemMut.isPending}
                onClick={() =>
                  edicaoAbertaId &&
                  adicionarItemMut.mutate({
                    edicaoTabelaId: edicaoAbertaId,
                    itens: [
                      {
                        codigo: itemCodigo.trim(),
                        nome: itemNome.trim(),
                        grupoEspecialidade: itemGrupo.trim() || null,
                        valorBase: Number(itemValor),
                      },
                    ],
                  })
                }
              >
                <Plus className="h-4 w-4 mr-1" /> Adicionar Item
              </Button>
            </div>
          </div>

          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Código</TableHead>
                <TableHead>Descrição</TableHead>
                <TableHead>Grupo</TableHead>
                <TableHead className="text-right">Valor Base</TableHead>
                <TableHead className="text-right">Ação</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {(itensQuery.data ?? []).map(item => (
                <TableRow key={item.id}>
                  <TableCell className="font-mono text-xs">{item.codigo}</TableCell>
                  <TableCell>{item.nome}</TableCell>
                  <TableCell className="text-xs text-muted-foreground">{item.grupoEspecialidade || "—"}</TableCell>
                  <TableCell className="text-right font-mono">R$ {Number(item.valorBase).toFixed(2)}</TableCell>
                  <TableCell className="text-right">
                    <Button
                      size="icon"
                      variant="ghost"
                      onClick={() => desativarItemMut.mutate({ itemId: item.id })}
                    >
                      <Trash2 className="h-4 w-4 text-destructive" />
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
