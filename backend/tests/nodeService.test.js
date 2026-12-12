const nodeService = require('../services/nodeService');
const { dbRun, withTransaction, NodeRepository, SubscriptionRepository } = require('../utils/database/operations');
const { extractNodeName, setNodeName, tryDecodeNodeContent, cleanNodeLink, getNodeType } =
  require('../utils/validators/nodeParser');
const ApiError = require('../utils/ApiError');

jest.mock('../utils/database/operations');
jest.mock('../protocols/ProtocolFactory', () => ({
  getProtocolFactory: () => ({ parseNode: link => /^(ss|vmess|vless):/.test(link) ? {} : null }),
}));
jest.mock('../utils/validators/nodeParser', () => ({
  extractNodeName: jest.fn(link => link.split('#')[1] || 'Test Node'),
  setNodeName: jest.fn((link, name) => `${link.split('#')[0]}#${encodeURIComponent(name)}`),
  tryDecodeNodeContent: jest.fn(link => link),
  cleanNodeLink: jest.fn(link => link),
  getNodeType: jest.fn(() => 'ss'),
}));
jest.mock('../utils/helpers', () => ({
  ...jest.requireActual('../utils/helpers'),
  safeBase64Decode: jest.fn(str => str),
}));
jest.mock('../utils/ApiError');

describe('NodeService', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    withTransaction.mockImplementation(callback => callback({
      get: async sql => {
        if (sql.includes("FROM node_groups")) return { id: 8 };
        if (sql.includes("MAX(node_order)")) return { next: 0 };
        if (sql.includes("SELECT name, group_id")) return { name: "Old", group_id: 8 };
      },
      run: dbRun,
    }));
    SubscriptionRepository.findByPath.mockResolvedValue([{ id: 1 }]);
    NodeRepository.findBySubscriptionPath = jest.fn();
    NodeRepository.create = jest.fn();
  });

  describe('getNodes', () => {
    it('should return nodes for subscription', async () => {
      const mockNodes = [
        { id: 1, name: 'Node 1', original_link: 'ss://server1' },
        { id: 2, name: 'Node 2', original_link: 'vmess://server2' }
      ];
      
      NodeRepository.findBySubscriptionPath.mockResolvedValue(mockNodes);

      const result = await nodeService.getNodes('test-subscription');

      expect(NodeRepository.findBySubscriptionPath).toHaveBeenCalledWith('test-subscription');
      expect(result).toEqual(mockNodes);
    });

    it('should handle empty nodes list', async () => {
      NodeRepository.findBySubscriptionPath.mockResolvedValue([]);

      const result = await nodeService.getNodes('test-subscription');

      expect(result).toEqual([]);
    });

    it('should handle database errors', async () => {
      const error = new Error('Database error');
      NodeRepository.findBySubscriptionPath.mockRejectedValue(error);

      await expect(nodeService.getNodes('test-subscription'))
        .rejects.toThrow(error);
    });
  });

  describe('createNode', () => {
    it('should create node successfully', async () => {
      const subscriptionPath = 'test-subscription';
      const name = 'Test Node';
      const content = 'ss://server:port';
      const order = 123;

      NodeRepository.create.mockResolvedValue();

      await nodeService.createNode(subscriptionPath, name, content, order);

      expect(SubscriptionRepository.findByPath).toHaveBeenCalledWith(subscriptionPath);
      expect(cleanNodeLink).toHaveBeenCalledWith(content);
      expect(tryDecodeNodeContent).toHaveBeenCalledWith(content);
      expect(setNodeName).toHaveBeenCalledWith(content, name);
      expect(NodeRepository.create).toHaveBeenCalledWith({
        subscriptionId: 1,
        groupId: 8,
        name: name,
        originalLink: content + '#Test%20Node',
        nodeOrder: order,
        type: 'ss'
      });
    });

    it('should create node with default order', async () => {
      const subscriptionPath = 'test-subscription';
      const name = 'Test Node';
      const content = 'vmess://server';

      NodeRepository.create.mockResolvedValue();

      await nodeService.createNode(subscriptionPath, name, content);

      expect(NodeRepository.create).toHaveBeenCalledWith({
        subscriptionId: 1,
        groupId: 8,
        name: name,
        originalLink: content + '#Test%20Node',
        nodeOrder: 0,
        type: 'ss'
      });
    });

    it('should throw error for missing content', async () => {
      const subscriptionPath = 'test-subscription';
      const name = 'Test Node';
      const content = '';
      const MockedApiError = ApiError;
      MockedApiError.mockImplementation((code, message) => new Error(message));

      await expect(nodeService.createNode(subscriptionPath, name, content))
        .rejects.toThrow('nodes.content_required');
    });

    it('should throw error for invalid node format', async () => {
      const subscriptionPath = 'test-subscription';
      const name = 'Test Node';
      const content = 'invalid-link';
      
      const MockedApiError = ApiError;
      MockedApiError.mockImplementation((code, message) => new Error(message));

      await expect(nodeService.createNode(subscriptionPath, name, content))
        .rejects.toThrow('nodes.unsupported_format');
    });

    it('should extract node name when not provided', async () => {
      const subscriptionPath = 'test-subscription';
      const name = null;
      const content = 'ss://server:port#MyNode';
      
      extractNodeName.mockReturnValue('MyNode');
      NodeRepository.create.mockResolvedValue();

      await nodeService.createNode(subscriptionPath, name, content);

      expect(NodeRepository.create).toHaveBeenCalledWith({
        subscriptionId: 1,
        groupId: 8,
        name: 'MyNode',
        originalLink: content,
        nodeOrder: 0,
        type: 'ss'
      });
    });
  });

  describe('updateNode', () => {
    it('should update node successfully', async () => {
      const subscriptionPath = 'test-subscription';
      const nodeId = 123;
      const content = 'vmess://updated-server';
      
      dbRun.mockResolvedValue({ changes: 1 });

      await nodeService.updateNode(subscriptionPath, nodeId, content);

      expect(SubscriptionRepository.findByPath).toHaveBeenCalledWith(subscriptionPath);
      expect(dbRun).toHaveBeenCalledWith(
        'UPDATE nodes SET original_link = ?, name = ?, type = ?, group_id = ? WHERE id = ? AND subscription_id = ?',
        [content, expect.any(String), 'ss', 8, nodeId, 1]
      );
    });

    it('should throw error for missing content', async () => {
      const subscriptionPath = 'test-subscription';
      const nodeId = 123;
      const content = '';
      const MockedApiError = ApiError;
      MockedApiError.mockImplementation((code, message) => new Error(message));

      await expect(nodeService.updateNode(subscriptionPath, nodeId, content))
        .rejects.toThrow('nodes.content_required');
    });

    it('should try decode node content', async () => {
      const subscriptionPath = 'test-subscription';
      const nodeId = 123;
      const content = 'base64content';
      const decodedContent = 'vmess://decoded-server';
      
      tryDecodeNodeContent.mockReturnValue(decodedContent);
      extractNodeName.mockReturnValue('DecodedNode');
      getNodeType.mockReturnValue('vmess');
      dbRun.mockResolvedValue({ changes: 1 });

      await nodeService.updateNode(subscriptionPath, nodeId, content);

      expect(tryDecodeNodeContent).toHaveBeenCalledWith(content);
      expect(dbRun).toHaveBeenCalledWith(
        'UPDATE nodes SET original_link = ?, name = ?, type = ?, group_id = ? WHERE id = ? AND subscription_id = ?',
        [decodedContent, 'DecodedNode', 'vmess', 8, nodeId, 1]
      );
    });

    it('should write a custom name back to the original link', async () => {
      const subscriptionPath = 'test-subscription';
      const nodeId = 123;
      const content = 'vless://uuid@server:443#Old%20Name';
      const customName = 'New Node';
      const renamedLink = 'vless://uuid@server:443#New%20Node';

      tryDecodeNodeContent.mockImplementation((link) => link);
      cleanNodeLink.mockImplementation((link) => link);
      getNodeType.mockReturnValue('ss');
      setNodeName.mockReturnValue(renamedLink);
      extractNodeName.mockReturnValue(customName);
      dbRun.mockResolvedValue({ changes: 1 });

      await nodeService.updateNode(subscriptionPath, nodeId, content, customName);

      expect(setNodeName).toHaveBeenCalledWith(content, customName);
      expect(dbRun).toHaveBeenCalledWith(
        'UPDATE nodes SET original_link = ?, name = ?, type = ?, group_id = ? WHERE id = ? AND subscription_id = ?',
        [renamedLink, customName, 'ss', 8, nodeId, 1]
      );
    });

    it('rejects invalid decoded content before writing', async () => {
      const subscriptionPath = 'test-subscription';
      const nodeId = 123;
      const content = 'invalid-base64';
      
      tryDecodeNodeContent.mockReturnValue(content);
      getNodeType.mockReturnValue('ss');
      dbRun.mockResolvedValue({ changes: 1 });

      await expect(nodeService.updateNode(subscriptionPath, nodeId, content)).rejects.toThrow('nodes.unsupported_format');
      expect(dbRun).not.toHaveBeenCalled();
    });
  });

  describe('deleteNode', () => {
    it('should delete node successfully', async () => {
      const subscriptionPath = 'test-subscription';
      const nodeId = 123;
      
      NodeRepository.remove.mockResolvedValue({ changes: 1 });

      await nodeService.deleteNode(subscriptionPath, nodeId);

      expect(SubscriptionRepository.findByPath).toHaveBeenCalledWith(subscriptionPath);
      expect(NodeRepository.remove).toHaveBeenCalledWith(1, [nodeId]);
    });

    it('should handle database errors', async () => {
      const subscriptionPath = 'test-subscription';
      const nodeId = 123;
      const error = new Error('Delete failed');
      
      NodeRepository.remove.mockRejectedValue(error);

      await expect(nodeService.deleteNode(subscriptionPath, nodeId))
        .rejects.toThrow(error);
    });
  });

  describe('toggleNode', () => {
    it('should enable node successfully', async () => {
      const subscriptionPath = 'test-subscription';
      const nodeId = 123;
      const enabled = true;
      
      dbRun.mockResolvedValue({ changes: 1 });

      await nodeService.toggleNode(subscriptionPath, nodeId, enabled);

      expect(SubscriptionRepository.findByPath).toHaveBeenCalledWith(subscriptionPath);
      expect(dbRun).toHaveBeenCalledWith(
        'UPDATE nodes SET enabled = ? WHERE id = ? AND subscription_id = ? AND source_excluded = 0 AND source_missing = 0',
        [1, nodeId, 1]
      );
    });

    it('should disable node successfully', async () => {
      const subscriptionPath = 'test-subscription';
      const nodeId = 123;
      const enabled = false;
      
      dbRun.mockResolvedValue({ changes: 1 });

      await nodeService.toggleNode(subscriptionPath, nodeId, enabled);

      expect(dbRun).toHaveBeenCalledWith(
        'UPDATE nodes SET enabled = ? WHERE id = ? AND subscription_id = ? AND source_excluded = 0 AND source_missing = 0',
        [0, nodeId, 1]
      );
    });

    it('should throw error for non-boolean enabled', async () => {
      const subscriptionPath = 'test-subscription';
      const nodeId = 123;
      const enabled = 'true';
      const MockedApiError = ApiError;
      MockedApiError.mockImplementation((code, message) => new Error(message));

      await expect(nodeService.toggleNode(subscriptionPath, nodeId, enabled))
        .rejects.toThrow('nodes.invalid_enabled');
    });

    it('should handle database errors', async () => {
      const subscriptionPath = 'test-subscription';
      const nodeId = 123;
      const enabled = true;
      const error = new Error('Update failed');
      
      dbRun.mockRejectedValue(error);

      await expect(nodeService.toggleNode(subscriptionPath, nodeId, enabled))
        .rejects.toThrow(error);
    });
  });

  describe('reorderNodes', () => {
    it('should reorder nodes successfully', async () => {
      const subscriptionPath = 'test-subscription';
      const orders = [
        { id: 1, order: 0 },
        { id: 2, order: 1 },
        { id: 3, order: 2 }
      ];
      NodeRepository.reorder.mockResolvedValue({ changes: orders.length });

      await nodeService.reorderNodes(subscriptionPath, orders);

      expect(SubscriptionRepository.findByPath).toHaveBeenCalledWith(subscriptionPath);
      expect(withTransaction).toHaveBeenCalled();
      expect(NodeRepository.reorder).toHaveBeenCalledWith(1, orders);
    });

    it('should throw error for empty orders array', async () => {
      const subscriptionPath = 'test-subscription';
      const orders = [];
      const MockedApiError = ApiError;
      MockedApiError.mockImplementation((code, message) => new Error(message));

      await expect(nodeService.reorderNodes(subscriptionPath, orders))
        .rejects.toThrow('nodes.invalid_orders');
    });

    it('should throw error for non-array orders', async () => {
      const subscriptionPath = 'test-subscription';
      const orders = 'invalid';
      const MockedApiError = ApiError;
      MockedApiError.mockImplementation((code, message) => new Error(message));

      await expect(nodeService.reorderNodes(subscriptionPath, orders))
        .rejects.toThrow('nodes.invalid_orders');
    });

    it('should handle transaction errors', async () => {
      const subscriptionPath = 'test-subscription';
      const orders = [{ id: 1, order: 0 }];
      const error = new Error('Transaction failed');
      
      withTransaction.mockRejectedValue(error);

      await expect(nodeService.reorderNodes(subscriptionPath, orders))
        .rejects.toThrow(error);
    });
  });
});
