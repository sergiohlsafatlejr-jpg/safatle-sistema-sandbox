import { useState } from "react";
import DashboardLayout from "@/components/DashboardLayout";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Plus, Building2, Pencil, Search, Trash2 } from "lucide-react";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { toast } from "sonner";

const UFS_BRASIL = [
  { uf: "GO", label: "GO — Goiás (ICMS 19%)" },
  { uf: "DF", label: "DF — Distrito Federal (ICMS 20%)" },
  { uf: "SP", label: "SP — São Paulo (ICMS 18%)" },
  { uf: "MG", label: "MG — Minas Gerais (ICMS 18%)" },
  { uf: "MT", label: "MT — Mato Grosso (ICMS 17%)" },
  { uf: "MS", label: "MS — Mato Grosso do Sul (ICMS 17%)" },
  { uf: "TO", label: "TO — Tocantins (ICMS 20%)" },
  { uf: "RJ", label: "RJ — Rio de Janeiro (ICMS 22%)" },
  { uf: "BA", label: "BA — Bahia (ICMS 20,5%)" },
  { uf: "PR", label: "PR — Paraná (ICMS 19,5%)" },
  { uf: "SC", label: "SC — Santa Catarina (ICMS 17%)" },
  { uf: "RS", label: "RS — Rio Grande do Sul (ICMS 17%)" },
  { uf: "ES", label: "ES — Espírito Santo (ICMS 17%)" },
  { uf: "PA", label: "PA — Pará (ICMS 19%)" },
  { uf: "PE", label: "PE — Pernambuco (ICMS 20,5%)" },
  { uf: "CE", label: "CE — Ceará (ICMS 20%)" },
  { uf: "MA", label: "MA — Maranhão (ICMS 22%)" },
  { uf: "PI", label: "PI — Piauí (ICMS 21%)" },
  { uf: "RN", label: "RN — Rio Grande do Norte (ICMS 18%)" },
  { uf: "PB", label: "PB — Paraíba (ICMS 20%)" },
  { uf: "AL", label: "AL — Alagoas (ICMS 19%)" },
  { uf: "SE", label: "SE — Sergipe (ICMS 19%)" },
  { uf: "AM", label: "AM — Amazonas (ICMS 20%)" },
  { uf: "RO", label: "RO — Rondônia (ICMS 19,5%)" },
  { uf: "AC", label: "AC — Acre (ICMS 19%)" },
  { uf: "AP", label: "AP — Amapá (ICMS 18%)" },
  { uf: "RR", label: "RR — Roraima (ICMS 20%)" },
];

export default function Estabelecimentos() {
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [formData, setFormData] = useState({ nome: "", cnpj: "", cnes: "", uf: "GO", endereco: "" });
  const [busca, setBusca] = useState("");
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [deletingId, setDeletingId] = useState<number | null>(null);
  const [deletingNome, setDeletingNome] = useState("");

  const { data: estabelecimentos, isLoading, refetch } = trpc.estabelecimentos.list.useQuery();
  
  const createMutation = trpc.estabelecimentos.create.useMutation({
    onSuccess: () => {
      toast.success("Estabelecimento criado com sucesso!");
      refetch();
      closeDialog();
    },
    onError: (error) => toast.error(error.message),
  });

  const updateMutation = trpc.estabelecimentos.update.useMutation({
    onSuccess: () => {
      toast.success("Estabelecimento atualizado com sucesso!");
      refetch();
      closeDialog();
    },
    onError: (error) => toast.error(error.message),
  });

  const deleteMutation = trpc.estabelecimentos.delete.useMutation({
    onSuccess: () => {
      toast.success("Estabelecimento excluído com sucesso!");
      refetch();
      setDeleteDialogOpen(false);
      setDeletingId(null);
      setDeletingNome("");
    },
    onError: (error) => toast.error(error.message),
  });

  const closeDialog = () => {
    setIsDialogOpen(false);
    setEditingId(null);
    setFormData({ nome: "", cnpj: "", cnes: "", uf: "GO", endereco: "" });
  };

  const openEdit = (est: { id: number; nome: string; cnpj?: string | null; cnes?: string | null; uf?: string | null; endereco?: string | null }) => {
    setEditingId(est.id);
    setFormData({
      nome: est.nome,
      cnpj: est.cnpj || "",
      cnes: (est as any).cnes || "",
      uf: ((est as any).uf || "GO").toUpperCase(),
      endereco: est.endereco || "",
    });
    setIsDialogOpen(true);
  };

  const openDeleteDialog = (est: { id: number; nome: string }) => {
    setDeletingId(est.id);
    setDeletingNome(est.nome);
    setDeleteDialogOpen(true);
  };

  const handleDelete = () => {
    if (deletingId) {
      deleteMutation.mutate({ id: deletingId });
    }
  };

  const handleSubmit = () => {
    if (!formData.nome.trim()) {
      toast.error("Nome é obrigatório");
      return;
    }
    if (editingId) {
      updateMutation.mutate({ id: editingId, ...formData });
    } else {
      createMutation.mutate(formData);
    }
  };

  const toggleAtivo = (id: number, ativo: "sim" | "nao") => {
    updateMutation.mutate({ id, ativo: ativo === "sim" ? "nao" : "sim" });
  };

  const filteredEstabelecimentos = estabelecimentos?.filter((e) =>
    e.nome.toLowerCase().includes(busca.toLowerCase()) ||
    e.cnpj?.includes(busca)
  );

  return (
    <DashboardLayout>
      <div className="space-y-6">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-2xl font-bold">Estabelecimentos</h1>
            <p className="text-muted-foreground">Gerencie os hospitais, clínicas e o estado (UF/ICMS) para tabelas Brasíndice</p>
          </div>
          <Button onClick={() => setIsDialogOpen(true)}>
            <Plus className="mr-2 h-4 w-4" />
            Novo Estabelecimento
          </Button>
        </div>

        <Card>
          <CardHeader>
            <div className="flex items-center justify-between">
              <CardTitle className="flex items-center gap-2">
                <Building2 className="h-5 w-5" />
                Lista de Estabelecimentos
              </CardTitle>
              <div className="relative w-64">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                <Input
                  placeholder="Buscar por nome ou CNPJ..."
                  value={busca}
                  onChange={(e) => setBusca(e.target.value)}
                  className="pl-9"
                />
              </div>
            </div>
          </CardHeader>
          <CardContent>
            {isLoading ? (
              <div className="text-center py-8 text-muted-foreground">Carregando...</div>
            ) : !filteredEstabelecimentos?.length ? (
              <div className="text-center py-8 text-muted-foreground">
                Nenhum estabelecimento cadastrado
              </div>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Nome</TableHead>
                    <TableHead>UF (ICMS)</TableHead>
                    <TableHead>CNPJ</TableHead>
                    <TableHead>Endereço</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="text-right">Ações</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filteredEstabelecimentos.map((est) => (
                    <TableRow key={est.id}>
                      <TableCell className="font-medium">{est.nome}</TableCell>
                      <TableCell>
                        <Badge variant="outline" className="font-mono">
                          {((est as any).uf || "GO").toUpperCase()}
                        </Badge>
                      </TableCell>
                      <TableCell>{est.cnpj || "-"}</TableCell>
                      <TableCell className="max-w-xs truncate">{est.endereco || "-"}</TableCell>
                      <TableCell>
                        <Badge
                          variant={est.ativo === "sim" ? "default" : "secondary"}
                          className="cursor-pointer"
                          onClick={() => toggleAtivo(est.id, est.ativo)}
                        >
                          {est.ativo === "sim" ? "Ativo" : "Inativo"}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-right">
                        <div className="flex justify-end gap-1">
                          <Button variant="ghost" size="sm" onClick={() => openEdit(est)}>
                            <Pencil className="h-4 w-4" />
                          </Button>
                          <Button 
                            variant="ghost" 
                            size="sm" 
                            onClick={() => openDeleteDialog(est)}
                            className="text-red-500 hover:text-red-700 hover:bg-red-50"
                          >
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>
      </div>

      <Dialog open={isDialogOpen} onOpenChange={setIsDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {editingId ? "Editar Estabelecimento" : "Novo Estabelecimento"}
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-4">
            <div className="space-y-2">
              <Label htmlFor="nome">Nome *</Label>
              <Input
                id="nome"
                value={formData.nome}
                onChange={(e) => setFormData({ ...formData, nome: e.target.value })}
                placeholder="Hospital São Lucas"
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-2">
                <Label htmlFor="cnpj">CNPJ</Label>
                <Input
                  id="cnpj"
                  value={formData.cnpj}
                  onChange={(e) => setFormData({ ...formData, cnpj: e.target.value })}
                  placeholder="00.000.000/0001-00"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="cnes">CNES</Label>
                <Input
                  id="cnes"
                  value={formData.cnes}
                  onChange={(e) => setFormData({ ...formData, cnes: e.target.value })}
                  placeholder="Ex: 2337819"
                  maxLength={7}
                />
              </div>
            </div>
            <div className="space-y-2">
              <Label>Estado / UF (Base ICMS Brasíndice)</Label>
              <Select
                value={formData.uf}
                onValueChange={(value) => setFormData({ ...formData, uf: value })}
              >
                <SelectTrigger>
                  <SelectValue placeholder="Selecione a UF..." />
                </SelectTrigger>
                <SelectContent>
                  {UFS_BRASIL.map((item) => (
                    <SelectItem key={item.uf} value={item.uf}>
                      {item.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-[11px] text-muted-foreground">
                Define qual tabela estadual do Brasíndice (alíquota ICMS) será aplicada aos contratos deste hospital.
              </p>
            </div>
            <div className="space-y-2">
              <Label htmlFor="endereco">Endereço</Label>
              <Input
                id="endereco"
                value={formData.endereco}
                onChange={(e) => setFormData({ ...formData, endereco: e.target.value })}
                placeholder="Rua das Flores, 123 - Centro"
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={closeDialog}>
              Cancelar
            </Button>
            <Button onClick={handleSubmit} disabled={createMutation.isPending || updateMutation.isPending}>
              {editingId ? "Salvar" : "Criar"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Dialog de confirmação de exclusão */}
      <AlertDialog open={deleteDialogOpen} onOpenChange={setDeleteDialogOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Excluir Estabelecimento</AlertDialogTitle>
            <AlertDialogDescription>
              Tem certeza que deseja excluir o estabelecimento <strong>{deletingNome}</strong>?
              <br /><br />
              Esta ação não pode ser desfeita. Se houver arquivos ou convênios vinculados, 
              a exclusão será bloqueada.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              onClick={handleDelete}
              className="bg-red-600 hover:bg-red-700"
              disabled={deleteMutation.isPending}
            >
              {deleteMutation.isPending ? "Excluindo..." : "Excluir"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </DashboardLayout>
  );
}
