import React from 'react';
import './profile-contact.css';

export function ProfileContactHeader({ id, title, artwork, description, children }) {
  return (
    <div className="contact-spread">
      <div className="contact-intro">
        <img className="contact-print" src={artwork} width="160" height="160" alt="" />
        <div className="contact-copy">
          <h2 id={id}>{title}</h2>
          <p>{description}</p>
        </div>
      </div>
      <div className="contact-address">{children}</div>
    </div>
  );
}

export const formatContactPhone = (number) => number?.replace(/^(\+91)(\d{5})(\d{5})$/, '$1 $2 $3');
