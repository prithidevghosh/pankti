import React from 'react';
import { FileText } from 'lucide-react';
import templates from '../../../shared/whatsapp-templates.json';
import './whatsapp-template-preview.css';

export function WhatsAppTemplatePreview({ staff = false }) {
  return (
    <details className="wa-message-preview">
      <summary>
        {staff ? 'Preview the staff welcome message' : 'Preview the two WhatsApp templates'}
      </summary>
      <div className="wa-message-samples">
        {(staff ? ['staff'] : ['owner', 'vendor']).map((role) => {
          const { components } = templates[role];
          const sample = role === 'owner' ? 'Stock review' : 'Purchase order';
          return (
            <article key={role}>
              <h3>
                {
                  { owner: 'To the owner', vendor: 'To the supplier', staff: 'When staff say hello' }[
                    role
                  ]
                }
              </h3>
              {!staff && (
                <a href={'/whatsapp/' + role + '-sample.pdf'} target="_blank" rel="noreferrer">
                  <FileText size={16} aria-hidden="true" />
                  {sample} · Sample PDF
                </a>
              )}
              <p>{components.find((c) => c.type === 'BODY').text}</p>
              {!staff && <small>{components.find((c) => c.type === 'FOOTER').text}</small>}
              {role === 'owner' && (
                <div className="wa-sample-replies" aria-label="Quick replies shown in WhatsApp">
                  {components
                    .find((c) => c.type === 'BUTTONS')
                    .buttons.map((b) => (
                      <span key={b.text}>{b.text}</span>
                    ))}
                </div>
              )}
            </article>
          );
        })}
      </div>
    </details>
  );
}
