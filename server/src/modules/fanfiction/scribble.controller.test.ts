import { type ExecutionContext, UnauthorizedException } from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { Test } from '@nestjs/testing';
import { describe, expect, it, vi } from 'vitest';
import { PermissionService } from '../../common/services/permission.service';
import { storageConfig } from '../../config/config';
import { UserService } from '../user/user.service';
import { ScribbleDeviceGuard } from './scribble.controller';

describe('ScribbleHub device pairing', () => {
  it('requires a paired token, an active user, current credentials and administration access', async () => {
    const folder = await mkdtemp(join(tmpdir(), 'scribble-pair-'));
    const user = { id: 5, active: true, tokenVersion: 2, isSuperuser: true };
    const users = { findByIdWithPermissions: vi.fn().mockResolvedValue(user) };
    const module = await Test.createTestingModule({
      providers: [
        ScribbleDeviceGuard,
        PermissionService,
        { provide: UserService, useValue: users },
        { provide: storageConfig.KEY, useValue: { appDataPath: folder } },
      ],
    }).compile();
    try {
      const guard = module.get(ScribbleDeviceGuard);
      const token = randomBytes(32).toString('hex');
      const request = { headers: { authorization: 'Bearer ' + token } };
      const ctx = { switchToHttp: () => ({ getRequest: () => request }) } as ExecutionContext;
      await expect(guard.canActivate(ctx)).rejects.toThrow(UnauthorizedException);
      await writeFile(
        join(folder, 'scribble-device.json'),
        JSON.stringify({ userId: 5, libraryId: 7, tokenVersion: 2, digest: createHash('sha256').update(token).digest('hex') }),
      );
      request.headers.authorization = 'Bearer ' + '0'.repeat(64);
      await expect(guard.canActivate(ctx)).rejects.toThrow(UnauthorizedException);
      expect(users.findByIdWithPermissions).not.toHaveBeenCalled();
      request.headers.authorization = 'Bearer ' + token;
      for (const change of [{ active: false }, { tokenVersion: 3 }, { isSuperuser: false }]) {
        users.findByIdWithPermissions.mockResolvedValueOnce({ ...user, ...change });
        await expect(guard.canActivate(ctx)).rejects.toThrow(UnauthorizedException);
      }
      expect(await guard.canActivate(ctx)).toBe(true);
      expect(request).toMatchObject({ user, deviceLibrary: 7 });
    } finally {
      await module.close();
      await rm(folder, { recursive: true, force: true });
    }
  });
});
