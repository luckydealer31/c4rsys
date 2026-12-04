import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate } from "react-router";

import { api } from "../../api/client";
import type { Company, CompanySummary, User } from "../../api/types";
import { useCommand } from "../../api/useCommand";
import { Avatar, ImagePicker } from "../../components/images";
import { InvitationsSection } from "../account/InvitationsPage";
import { OwnershipRequestsSection } from "../account/OwnershipRequests";
import { TimeZoneSelect } from "../../components/TimeZoneSelect";
import { Icon } from "../../components/icons";
import { ErrorMessage, Field, Loading, Modal } from "../../components/ui";
import { deviceTimeZone } from "../../time";

/** Companies of the user (§ 2.1.8) and creation of a new one (§ 3.1.1, § 22.1.4). The companies
 * are small tiles — logo, name, ID under it — and one more tile creates a company. What a person
 * is asked as a client or an owner of a vehicle is not here: it belongs to the personal cabinet
 * (customer's decisions of 04.12.2026). */
export function CompaniesPage({ user }: { user: User }) {
  const { t } = useTranslation();
  const companies = useQuery({
    queryKey: ["companies"],
    queryFn: async () => (await api<{ companies: CompanySummary[] }>("/companies")).companies,
  });
  const [creating, setCreating] = useState(false);

  return (
    <div className="page">
      <h1>{t("companies.title")}</h1>
      <InvitationsSection user={user} />
      <OwnershipRequestsSection />
      {companies.isLoading ? <Loading /> : null}
      <div className="company-tiles" data-testid="company-tiles">
        {(companies.data ?? []).map((company) => (
          <Link key={company.public_id} className="company-tile" to={`/c/${company.public_id}`}>
            <Avatar file={company.logo} name={company.display_name} size={72} square />
            <strong>{company.display_name}</strong>
            <span className="muted small">{company.public_id}</span>
          </Link>
        ))}
        <button type="button" className="company-tile create" onClick={() => setCreating(true)}>
          <span className="company-tile-plus">
            <Icon name="plus" size={28} />
          </span>
          <strong>{t("companies.create_title")}</strong>
        </button>
      </div>
      {creating ? (
        <Modal title={t("companies.create_title")} onClose={() => setCreating(false)}>
          <CreateCompany user={user} />
        </Modal>
      ) : null}
    </div>
  );
}

function CreateCompany({ user }: { user: User }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const client = useQueryClient();
  const [name, setName] = useState("");
  const [logo, setLogo] = useState<string | null>(null);
  // The user's time zone is proposed and must be confirmed or changed (§ 22.1.4).
  const [timezone, setTimezone] = useState(user.timezone || deviceTimeZone());
  const create = useCommand<
    { display_name: string; timezone: string; logo?: string },
    { company: Company }
  >("/companies");

  async function submit(event: FormEvent) {
    event.preventDefault();
    const result = await create.run({
      display_name: name,
      timezone,
      ...(logo ? { logo } : {}),
    });
    if (result) {
      void client.invalidateQueries({ queryKey: ["companies"] });
      navigate(`/c/${result.company.public_id}/setup`);
    }
  }

  return (
    <>
      {!user.has_full_name ? (
        <div className="alert warn">
          {t("companies.name_required")} <Link to="/profile">{t("companies.to_profile")}</Link>
        </div>
      ) : null}
      <form className="stack" onSubmit={submit}>
        <div className="stack">
          <Field label={t("companies.display_name")}>
            <input value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
          <Field label={t("companies.timezone")} hint={t("companies.timezone_hint")}>
            <TimeZoneSelect value={timezone} onChange={setTimezone} />
          </Field>
        </div>
        <Field label={t("companies.logo")} hint={t("companies.logo_hint")}>
          <ImagePicker
            purpose="company_logo"
            value={logo}
            name={name}
            square
            onChange={setLogo}
          />
        </Field>
        <ErrorMessage error={create.error} />
        <div className="actions">
          <button type="submit" disabled={!user.has_full_name || !name.trim() || create.pending}>
            {t("companies.create")}
          </button>
        </div>
      </form>
    </>
  );
}
