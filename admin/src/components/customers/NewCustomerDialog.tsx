// Modal form to add a customer with one required contact and optional extras
// (for example the director and the head teacher of a school).
import { useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import FormDialog from "../common/FormDialog";
import FormField from "../forms/FormField";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { isMalawiPhone, normalizeMalawiPhone } from "../../utils/phone";
import type { CustomerType } from "../../types/customer";
import { CUSTOMER_TYPES } from "./customerOptions";

export interface NewCustomerPayload {
  name: string;
  type: CustomerType;
  area: string;
  contacts: { name: string; role: string; phone: string; isPrimary: boolean }[];
}

interface NewCustomerDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreate: (payload: NewCustomerPayload) => Promise<void>;
}

interface ContactDraft {
  id: number;
  name: string;
  role: string;
  phone: string;
}

const MAX_CONTACTS = 4;

function emptyContact(id: number): ContactDraft {
  return { id, name: "", role: "", phone: "" };
}

// An extra contact left completely empty is simply ignored.
function isBlank(c: ContactDraft): boolean {
  return c.name.trim() === "" && c.phone.trim() === "";
}

function nameOk(c: ContactDraft): boolean {
  return c.name.trim().length >= 2;
}

export default function NewCustomerDialog({
  open,
  onOpenChange,
  onCreate,
}: NewCustomerDialogProps) {
  const [name, setName] = useState("");
  const [type, setType] = useState<CustomerType>("BUSINESS");
  const [area, setArea] = useState("");
  const [contacts, setContacts] = useState<ContactDraft[]>([emptyContact(0)]);
  const [nextId, setNextId] = useState(1);

  // State starts clean because the parent remounts this dialog on every open.

  function updateContact(id: number, patch: Partial<ContactDraft>) {
    setContacts((list) =>
      list.map((c) => (c.id === id ? { ...c, ...patch } : c)),
    );
  }

  function addContact() {
    setContacts((list) =>
      list.length >= MAX_CONTACTS ? list : [...list, emptyContact(nextId)],
    );
    setNextId((n) => n + 1);
  }

  function removeContact(id: number) {
    setContacts((list) => list.filter((c) => c.id !== id));
  }

  const primary = contacts[0];
  const extras = contacts.slice(1);

  const primaryOk = nameOk(primary) && isMalawiPhone(primary.phone);
  const extrasOk = extras.every(
    (c) => isBlank(c) || (nameOk(c) && isMalawiPhone(c.phone)),
  );
  const canSubmit = name.trim().length >= 2 && primaryOk && extrasOk;

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title="New customer"
      description="Add the customer and the people we deal with. Only the first contact is required."
      submitLabel="Add customer"
      submittingLabel="Adding…"
      submitDisabled={!canSubmit}
      onSubmit={() =>
        onCreate({
          name: name.trim(),
          type,
          area: area.trim(),
          contacts: [primary, ...extras.filter((c) => !isBlank(c))].map(
            (c, index) => ({
              name: c.name.trim(),
              role: c.role.trim(),
              phone: normalizeMalawiPhone(c.phone),
              isPrimary: index === 0,
            }),
          ),
        })
      }
    >
      <FormField label="Customer name" htmlFor="nc-name">
        <Input
          id="nc-name"
          autoFocus
          required
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="e.g. St. Andrews School"
        />
      </FormField>

      <div className="grid gap-4 sm:grid-cols-2">
        <FormField label="Type" htmlFor="nc-type">
          <Select
            value={type}
            onValueChange={(v) => setType(v as CustomerType)}
          >
            <SelectTrigger id="nc-type">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {CUSTOMER_TYPES.map((t) => (
                <SelectItem key={t.value} value={t.value}>
                  {t.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </FormField>
        <FormField
          label="Area"
          htmlFor="nc-area"
          hint="Optional, e.g. Madulira."
        >
          <Input
            id="nc-area"
            value={area}
            onChange={(e) => setArea(e.target.value)}
          />
        </FormField>
      </div>

      <div className="max-h-[40vh] space-y-5 overflow-y-auto border-t border-slate-200 pr-1 pt-4 dark:border-slate-700">
        {contacts.map((c, index) => {
          const isPrimary = index === 0;
          const blank = !isPrimary && isBlank(c);
          const phoneFilled = c.phone.trim() !== "";
          const phoneOk = isMalawiPhone(c.phone);

          const nameError =
            !isPrimary && !blank && !nameOk(c)
              ? "Enter the contact's name."
              : undefined;
          const phoneError =
            phoneFilled && !phoneOk
              ? "Enter a Malawi number, e.g. 0995 049 331."
              : !isPrimary && !blank && !phoneFilled
                ? "Enter a phone number."
                : undefined;

          return (
            <div key={c.id} className="space-y-4">
              <div className="flex items-center justify-between">
                <p className="text-sm font-medium">
                  {isPrimary ? "Main contact" : `Contact ${index + 1}`}
                  {!isPrimary && (
                    <span className="ml-1 font-normal text-slate-500 dark:text-slate-400">
                      (optional)
                    </span>
                  )}
                </p>
                {!isPrimary && (
                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    className="h-8 w-8"
                    title="Remove this contact"
                    aria-label={`Remove contact ${index + 1}`}
                    onClick={() => removeContact(c.id)}
                  >
                    <Trash2 aria-hidden />
                  </Button>
                )}
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <FormField
                  label="Contact person"
                  htmlFor={`nc-contact-${c.id}`}
                  error={nameError}
                >
                  <Input
                    id={`nc-contact-${c.id}`}
                    required={isPrimary}
                    value={c.name}
                    onChange={(e) =>
                      updateContact(c.id, { name: e.target.value })
                    }
                    placeholder="Full name"
                  />
                </FormField>
                <FormField
                  label="Phone number"
                  htmlFor={`nc-phone-${c.id}`}
                  error={phoneError}
                  hint={
                    phoneOk
                      ? `Will be saved as ${normalizeMalawiPhone(c.phone)}`
                      : "099…, 088… or +265…"
                  }
                >
                  <Input
                    id={`nc-phone-${c.id}`}
                    type="tel"
                    inputMode="tel"
                    required={isPrimary}
                    value={c.phone}
                    onChange={(e) =>
                      updateContact(c.id, { phone: e.target.value })
                    }
                    placeholder="0995049331"
                  />
                </FormField>
              </div>

              <FormField
                label="Role"
                htmlFor={`nc-role-${c.id}`}
                hint="Optional, e.g. Director or Head teacher."
              >
                <Input
                  id={`nc-role-${c.id}`}
                  value={c.role}
                  onChange={(e) =>
                    updateContact(c.id, { role: e.target.value })
                  }
                  placeholder="e.g. Director"
                />
              </FormField>
            </div>
          );
        })}

        {contacts.length < MAX_CONTACTS && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={addContact}
          >
            <Plus aria-hidden />
            Add another contact
          </Button>
        )}
      </div>
    </FormDialog>
  );
}
