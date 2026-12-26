import { Controller, Get, Inject } from '@nestjs/common';
import { Public } from './auth/auth.decorators';
import { ok } from './common/api-response';
import { DbService } from './database/db.service';

@Controller('health')
export class HealthController {
  constructor(@Inject(DbService) private readonly db: DbService) {}

  @Public()
  @Get()
  async check() {
    await this.db.query('SELECT 1');
    return ok({ status: 'healthy', dbMode: this.db.mode, timestamp: new Date().toISOString() }, 'Service healthy');
  }
}
