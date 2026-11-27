import { useEffect, useRef, useState, type ReactElement } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router';
import { Button } from '../design/components/Button.js';
import { MAIN_CONTENT_ID, SkipLink } from '../design/components/SkipLink.js';
import { Icon } from '../design/icons/Icon.js';
import { OfflineBanner } from '../offline/OfflineBanner.js';
import { SessionTimeout } from '../session/SessionTimeout.js';
import { useCurrentUser, useSession } from '../session/session-context.js';
import { BOTTOM_NAV, visibleGroups } from './navigation.js';
import styles from './AppShell.module.css';

/**
 * Mise en page des écrans connectés (§7, §10.6) :
 * ≥ 1200 px barre latérale ; 600–1199 px tiroir repliable ; < 600 px tiroir + barre basse.
 * À chaque navigation, le focus va au contenu principal (annonce de la nouvelle page).
 */
export function AppShell(): ReactElement {
  const me = useCurrentUser();
  const { logout } = useSession();
  const location = useLocation();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const mainRef = useRef<HTMLElement>(null);
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const firstRender = useRef(true);
  const isAdmin = me.user.role === 'admin';

  useEffect(() => {
    setDrawerOpen(false);
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    mainRef.current?.focus();
  }, [location.pathname]);

  useEffect(() => {
    if (!drawerOpen) return;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        setDrawerOpen(false);
        menuButtonRef.current?.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    document.querySelector<HTMLElement>('#navigation-principale a')?.focus();
    return () => document.removeEventListener('keydown', onKey);
  }, [drawerOpen]);

  // Changement de mot de passe imposé : écran isolé, sans navigation (§4.1).
  if (me.user.mustChangePassword) return <Outlet />;

  const closeDrawer = (): void => {
    setDrawerOpen(false);
    menuButtonRef.current?.focus();
  };

  return (
    <div className={styles.shell}>
      <SkipLink />
      <header className={styles.header}>
        <Button
          ref={menuButtonRef}
          variant="ghost"
          icon="menu"
          className={styles.menuButton}
          aria-expanded={drawerOpen}
          aria-controls="navigation-principale"
          onClick={() => setDrawerOpen((o) => !o)}
        >
          Menu
        </Button>
        <Link to="/" className={styles.brand}>
          <span className={styles.logo}>
            <Icon name="box" />
          </span>
          <span className={styles.brandText}>
            <span className={styles.cabinet}>{me.publicSettings.cabinetName}</span>
            <span className={styles.product}>Gestion du stock</span>
          </span>
        </Link>
        <span className={styles.spacer} />
        <Link to="/aide" className={styles.headerLink}>
          <Icon name="help" />
          <span className={styles.hideOnPhone}>Aide</span>
          <span className="visually-hidden"> (aide)</span>
        </Link>
        <Link to="/compte" className={styles.headerLink}>
          <Icon name="user" />
          <span className={styles.userName}>{me.user.displayName}</span>
          <span className="visually-hidden"> — mon compte</span>
        </Link>
        <Button
          variant="ghost"
          icon="logout"
          className={styles.hideOnPhone}
          onClick={() => void logout()}
        >
          Se déconnecter
        </Button>
      </header>

      <div className={styles.body}>
        {drawerOpen && (
          <button
            type="button"
            className={styles.backdrop}
            tabIndex={-1}
            aria-hidden="true"
            onClick={closeDrawer}
          />
        )}
        <nav
          id="navigation-principale"
          aria-label="Navigation principale"
          className={`${styles.sidebar} ${drawerOpen ? styles.sidebarOpen : ''}`}
        >
          <div className={styles.drawerHeader}>
            <span>Menu</span>
            <Button variant="ghost" icon="close" iconOnly onClick={closeDrawer}>
              Fermer le menu
            </Button>
          </div>
          {visibleGroups(isAdmin).map((group, gi) => (
            <div key={group.label}>
              <p className={styles.groupLabel} id={`nav-groupe-${gi}`}>
                {group.label}
              </p>
              <ul className={styles.navList} aria-labelledby={`nav-groupe-${gi}`}>
                {group.items.map((item) => (
                  <li key={item.to}>
                    <NavLink to={item.to} end={item.to === '/'} className={styles.navLink}>
                      <Icon name={item.icon} />
                      {item.label}
                    </NavLink>
                  </li>
                ))}
              </ul>
            </div>
          ))}
          <ul className={`${styles.navList} ${styles.drawerOnly}`}>
            <li>
              <button type="button" className={styles.navLink} onClick={() => void logout()}>
                <Icon name="logout" />
                Se déconnecter
              </button>
            </li>
          </ul>
        </nav>
        <main id={MAIN_CONTENT_ID} ref={mainRef} tabIndex={-1} className={styles.main}>
          <div className={styles.mainInner}>
            <OfflineBanner />
            <Outlet />
          </div>
        </main>
      </div>

      <nav aria-label="Navigation rapide" className={styles.bottomNav}>
        <ul className={styles.bottomList}>
          {BOTTOM_NAV.map((item) => (
            <li key={item.to}>
              <NavLink to={item.to} end={item.to === '/'} className={styles.bottomLink}>
                <Icon name={item.icon} />
                {item.label}
              </NavLink>
            </li>
          ))}
        </ul>
      </nav>
      <SessionTimeout />
    </div>
  );
}
